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
    // An empty name would hide every channel of ours that has none.
    else if (bareUsername(row.username))
      usernames.add(bareUsername(row.username));
  }
  return (channel: { telegramChatId: string; username?: string | null }) =>
    ids.has(channel.telegramChatId) ||
    usernames.has(bareUsername(channel.username));
}

/**
 * Every write of a workspace goes one at a time: a channel disappears with its
 * last access, and a parallel write must not lose the channel it adds to. The
 * wait is short, because account sync and publishing need the connection more.
 */
const inTurn = (
  db: PrismaClient,
  workspaceId: string,
  work: (tx: Prisma.TransactionClient) => Promise<void>,
) =>
  db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET LOCAL lock_timeout = '1s'`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`placement:${workspaceId}`}, 0))`;
      await work(tx);
    },
    { maxWait: 1_000, timeout: 4_000 },
  );

/**
 * Keeps what one read of Telegram said about our rights in channels that are not
 * ours. Only a complete read takes away rights it did not see, and an older read
 * never overrides a newer one. Throws when its turn does not come in time.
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
  await inTurn(db, workspaceId, async (tx) => {
    // An account is read as a whole list, so a later read of it says more than
    // this one about every channel. The bot is told of one channel at a time.
    if (
      sourceType === 'MTPROTO' &&
      (await tx.telegramPlacementChannelAccess.findFirst({
        where: {
          workspaceId,
          sourceId,
          sourceType,
          checkedAt: { gt: checkedAt },
        },
        select: { id: true },
      }))
    )
      return;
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
    await removeRemovedAccounts(tx, workspaceId);
  });
}

/** Takes the rights away, and with the last of them the channel. */
export async function removePlacementAccess(
  db: PrismaClient,
  source: Source & { workspaceId: string; telegramChatId?: string },
) {
  const { telegramChatId, ...where } = source;
  await inTurn(db, source.workspaceId, (tx) =>
    removeAccess(tx, {
      ...where,
      ...(telegramChatId ? { channel: { telegramChatId } } : {}),
    }),
  );
}

/** What an account left behind when its own clean-up did not get its turn. */
async function removeRemovedAccounts(
  tx: Prisma.TransactionClient,
  workspaceId: string,
) {
  const accounts = await tx.telegramUserAccountIntegration.findMany({
    where: { workspaceId },
    select: { id: true },
  });
  await removeAccess(tx, {
    workspaceId,
    sourceType: 'MTPROTO',
    sourceId: { notIn: accounts.map((account) => account.id) },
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
