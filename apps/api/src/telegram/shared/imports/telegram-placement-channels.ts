import type { Prisma, PrismaClient, TelegramSourceType } from '@prisma/client';
import { normalizeTelegramChannelId } from './telegram-post-url';

type Source = { sourceId: string; sourceType: TelegramSourceType };
type Seen = {
  id: string;
  title: string;
  username?: string | null;
  canManageInviteLinks: boolean;
};

const bareUsername = (value: string | null | undefined) =>
  (value ?? '').replace('@', '').trim().toLowerCase();

/** The workspace's own channels; the same rule the account sync matches them by. */
async function ownChannels(db: Prisma.TransactionClient, workspaceId: string) {
  const rows = await db.telegramChannel.findMany({
    where: { workspaceId, isActive: true },
    select: { telegramChatId: true, username: true },
  });
  const ids = new Set<string>();
  const usernames = new Set<string>();
  for (const row of rows) {
    const id = normalizeTelegramChannelId(row.telegramChatId);
    if (id) ids.add(id);
    else if (row.username) usernames.add(bareUsername(row.username));
  }
  return (channel: { telegramChatId: string; username?: string | null }) =>
    ids.has(channel.telegramChatId) ||
    usernames.has(bareUsername(channel.username));
}

/**
 * Keeps what one read of Telegram said about our rights in channels that are not
 * ours. Only a complete read takes away rights it did not see, and an older read
 * never overrides a newer one.
 */
export async function savePlacementChannels(
  db: PrismaClient,
  input: Source & {
    workspaceId: string;
    channels: Seen[];
    complete: boolean;
    checkedAt: Date;
  },
) {
  const { workspaceId, sourceId, sourceType, checkedAt } = input;
  await db.$transaction(async (tx) => {
    // Two reads of one account end in the order they were made.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`placement:${workspaceId}`}, 0))`;
    const isOwn = await ownChannels(tx, workspaceId);
    const seen = new Map(
      input.channels.flatMap((channel) => {
        const telegramChatId = normalizeTelegramChannelId(channel.id);
        const row = {
          title: channel.title,
          username: channel.username ?? null,
          canManageInviteLinks: channel.canManageInviteLinks,
        };
        return telegramChatId && !isOwn({ telegramChatId, ...row })
          ? [[telegramChatId, row] as const]
          : [];
      }),
    );
    await tx.telegramPlacementChannel.createMany({
      data: [...seen].map(([telegramChatId, { title, username }]) => ({
        workspaceId,
        telegramChatId,
        title,
        username,
      })),
      skipDuplicates: true,
    });
    const saved = await tx.telegramPlacementChannel.findMany({
      where: { workspaceId, telegramChatId: { in: [...seen.keys()] } },
      select: { id: true, telegramChatId: true, title: true, username: true },
    });
    for (const row of saved) {
      const { title, username } = seen.get(row.telegramChatId)!;
      if (row.title !== title || row.username !== username)
        await tx.telegramPlacementChannel.update({
          where: { id: row.id },
          data: { title, username },
        });
    }
    const source = { workspaceId, sourceId, sourceType };
    await tx.telegramPlacementChannelAccess.createMany({
      data: saved.map((row) => ({
        ...source,
        channelId: row.id,
        checkedAt,
        canManageInviteLinks: seen.get(row.telegramChatId)!
          .canManageInviteLinks,
      })),
      skipDuplicates: true,
    });
    for (const canManageInviteLinks of [true, false])
      await tx.telegramPlacementChannelAccess.updateMany({
        where: {
          ...source,
          checkedAt: { lt: checkedAt },
          channelId: {
            in: saved
              .filter(
                (row) =>
                  seen.get(row.telegramChatId)!.canManageInviteLinks ===
                  canManageInviteLinks,
              )
              .map((row) => row.id),
          },
        },
        data: { canManageInviteLinks, checkedAt },
      });
    if (input.complete)
      await removeAccess(tx, {
        ...source,
        checkedAt: { lt: checkedAt },
        channelId: { notIn: saved.map((row) => row.id) },
      });
  });
}

/** Takes the rights away, and with the last of them the channel. */
export async function removePlacementAccess(
  db: Prisma.TransactionClient,
  source: Source & { workspaceId: string; telegramChatId?: string },
) {
  const { telegramChatId, ...where } = source;
  await removeAccess(db, {
    ...where,
    ...(telegramChatId ? { channel: { telegramChatId } } : {}),
  });
}

async function removeAccess(
  db: Prisma.TransactionClient,
  where: Prisma.TelegramPlacementChannelAccessWhereInput & {
    workspaceId: string;
  },
) {
  const { count } = await db.telegramPlacementChannelAccess.deleteMany({
    where,
  });
  if (count)
    await db.telegramPlacementChannel.deleteMany({
      where: { workspaceId: where.workspaceId, accesses: { none: {} } },
    });
}

/**
 * Channels we place ads for, with who of ours has rights there. A channel that
 * has been added to our own is left out at once, before the next read of
 * Telegram drops its row.
 */
export async function listPlacementChannels(
  db: Prisma.TransactionClient,
  workspaceId: string,
) {
  const [isOwn, rows] = await Promise.all([
    ownChannels(db, workspaceId),
    db.telegramPlacementChannel.findMany({
      where: { workspaceId },
      select: {
        id: true,
        telegramChatId: true,
        title: true,
        username: true,
        accesses: {
          select: {
            sourceId: true,
            sourceType: true,
            canManageInviteLinks: true,
            checkedAt: true,
          },
        },
      },
      orderBy: [{ title: 'asc' }, { id: 'asc' }],
    }),
  ]);
  return rows.filter((row) => !isOwn(row));
}
