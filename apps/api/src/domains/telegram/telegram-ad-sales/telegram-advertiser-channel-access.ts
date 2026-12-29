import type { Prisma } from '@prisma/client';
import type { TelegramAdvertiserChannel } from '@telegram-system/shared';
import { listPlacementChannels } from '@api/telegram/shared/imports/telegram-placement-channels';
import { isBuiltInSystemBotSource } from '@api/telegram/shared/imports/telegram-source-access.types';
import {
  telegramAccountDisplayName,
  telegramBotDisplayName,
} from '@api/telegram/shared/imports/telegram-source-display-name';
import { findOwnChannels, usernameOf } from './telegram-advertiser-own-channel';

type Saved = {
  id: string;
  telegramChannelId: string | null;
  telegramChatId: string | null;
  links: { url: string }[];
};
type Access = NonNullable<TelegramAdvertiserChannel['access']>;
type Through = Access['through'][number];
export type ChannelAccess = {
  access: Access;
  telegramChannelId: string | null;
  photoUrl: string | null;
  chosenTitle: string | null;
};
type Source = {
  sourceId: string;
  sourceType: 'BOT' | 'MTPROTO';
  canManageInviteLinks: boolean;
};

/** The one value a list agrees on; two different ones tell nothing. */
const only = <T>(values: (T | null | undefined)[]) => {
  const found = new Set(values.filter((value) => value != null));
  return found.size === 1 ? ([...found][0] as T) : null;
};

/**
 * Whether an account or bot of ours may manage invite links in the clients'
 * channels, by our own data. Telegram is never asked: a channel we do not
 * recognise is "unknown", not "none".
 */
export async function readChannelAccess(
  db: Prisma.TransactionClient,
  workspaceId: string,
  saved: Saved[],
): Promise<Map<string, ChannelAccess>> {
  if (!saved.length) return new Map();
  const ownByLink = await findOwnChannels(
    db,
    workspaceId,
    saved.flatMap((row) => row.links.map((link) => link.url)),
  );
  const chats = saved.flatMap((row) => row.telegramChatId ?? []);
  const linked = saved.flatMap((row) => [
    row.telegramChannelId ?? [],
    ...row.links.map((link) => ownByLink(link.url)?.telegramChannelId ?? []),
  ]);
  const own = await db.telegramChannel.findMany({
    where: {
      workspaceId,
      isActive: true,
      archivedAt: null,
      OR: [
        { id: { in: linked.flat() } },
        { telegramChatId: { in: chats.flatMap((id) => [id, `-100${id}`]) } },
      ],
    },
    select: {
      id: true,
      telegramChatId: true,
      photoUrl: true,
      sourceAccesses: {
        select: {
          sourceId: true,
          sourceType: true,
          canManageInviteLinks: true,
        },
      },
    },
  });
  const placements = await listPlacementChannels(db, workspaceId);
  const rows = saved.map((row) => {
    const ownId =
      row.telegramChannelId ??
      only(row.links.map((link) => ownByLink(link.url)?.telegramChannelId));
    const ours =
      own.find((channel) => channel.id === ownId) ??
      own.find(
        (channel) =>
          row.telegramChatId &&
          channel.telegramChatId?.replace(/^-100/, '') === row.telegramChatId,
      );
    // A closed channel has no name, and neither does an invite: that is no match.
    const names = row.links.flatMap((link) => usernameOf(link.url) ?? []);
    const place =
      ours || ownId
        ? undefined
        : row.telegramChatId
          ? placements.find(
              (item) => item.telegramChatId === row.telegramChatId,
            )
          : placements.find(
              (item) =>
                item.id ===
                only(
                  placements
                    .filter(
                      (other) =>
                        other.username &&
                        names.includes(other.username.toLowerCase()),
                    )
                    .map((other) => other.id),
                ),
            );
    return {
      id: row.id,
      telegramChannelId: ours?.id ?? row.telegramChannelId,
      photoUrl: ours?.photoUrl ?? null,
      chosenTitle: (row.telegramChatId && place?.title) || null,
      sources: ours?.sourceAccesses ?? place?.accesses,
    };
  });
  const working = await workingSources(
    db,
    workspaceId,
    rows.flatMap((row) => row.sources ?? []),
  );
  return new Map(
    rows.map(({ id, sources, ...row }) => {
      const through = (sources ?? []).flatMap(
        (source) =>
          (source.canManageInviteLinks && working.get(source.sourceId)) || [],
      );
      through.sort((a, b) => a.kind.localeCompare(b.kind));
      const state = !sources ? 'unknown' : through.length ? 'links' : 'none';
      return [id, { ...row, access: { state, through } }];
    }),
  );
}

/** An account that can really be used, whatever rights it once had. */
export const workingAccount = {
  isActive: true,
  status: 'connected',
  sessionEncrypted: { not: null },
} satisfies Prisma.TelegramUserAccountIntegrationWhereInput;

/**
 * Those of the sources with the right to links that can use it: a switched-off
 * bot or a signed-out account has rights only on paper.
 */
export async function workingSources(
  db: Prisma.TransactionClient,
  workspaceId: string,
  sources: Source[],
) {
  const ids = (type: Source['sourceType']) => [
    ...new Set(
      sources.flatMap((item) =>
        item.sourceType === type && item.canManageInviteLinks
          ? item.sourceId
          : [],
      ),
    ),
  ];
  const bots = await db.telegramBotIntegration.findMany({
    where: { workspaceId, isActive: true, id: { in: ids('BOT') } },
    include: {
      runtimeInstances: { orderBy: { environment: 'desc' }, take: 1 },
    },
  });
  const accounts = await db.telegramUserAccountIntegration.findMany({
    where: {
      workspaceId,
      ...workingAccount,
      id: { in: ids('MTPROTO') },
    },
    select: {
      id: true,
      label: true,
      username: true,
      phoneMasked: true,
      firstName: true,
    },
  });
  return new Map<string, Through>([
    ...ids('BOT')
      .filter(isBuiltInSystemBotSource)
      .map((id): [string, Through] => [id, { kind: 'systemBot', name: null }]),
    ...bots.map((bot): [string, Through] => [
      bot.id,
      { kind: 'bot', name: telegramBotDisplayName(bot) },
    ]),
    ...accounts.map((account): [string, Through] => [
      account.id,
      { kind: 'account', name: telegramAccountDisplayName(account) },
    ]),
  ]);
}
