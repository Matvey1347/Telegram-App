import type { PrismaClient } from '@prisma/client';
import { normalizeClientLink } from '@telegram-system/shared';
import { normalizeTelegramChannelId } from '@api/telegram/shared/imports/telegram-post-url';

/** The code of an invite link, the only part of it anything else is built from. */
export const inviteHashOf = (url: string) =>
  /^t\.me\/\+([\w-]+)$/.exec(normalizeClientLink(url) ?? '')?.[1];

export const usernameOf = (url: string) =>
  /^t\.me\/([a-z][a-z\d_]{3,31})(?:[/?]|$)/.exec(
    normalizeClientLink(url) ?? '',
  )?.[1];

/**
 * What Telegram's public page of the channel is asked by: `+hash` or `username`.
 * Only for a link to the channel itself or its post; `t.me/addlist/x` is neither.
 */
export const pageLeadOf = (url: string) =>
  /^t\.me\/(\+[\w-]+|[a-z][a-z\d_]{3,31})(?:\/\d+)*(?:\?.*)?$/.exec(
    normalizeClientLink(url) ?? '',
  )?.[1];

/** One name for a channel's link however it is written: `+hash` or `username`. */
const leadOf = (url: string) => {
  const invite = inviteHashOf(url);
  return invite ? `+${invite}` : usernameOf(url);
};

/**
 * The workspace's own connected channels that clients' links lead to, by link.
 * Telegram is never asked. An invite known at two different channels tells nothing
 * about which one it is; a public name belongs to one channel, however many rows
 * we keep about it.
 */
export async function findOwnChannels(
  db: Pick<PrismaClient, 'telegramChannel'>,
  workspaceId: string,
  urls: string[],
) {
  const leads = [...new Set(urls.flatMap((url) => leadOf(url) ?? []))];
  const usernames = leads.filter((lead) => !lead.startsWith('+'));
  const spellings = leads
    .filter((lead) => lead.startsWith('+'))
    .flatMap((lead) => [
      `https://t.me/${lead}`,
      `https://t.me/joinchat/${lead.slice(1)}`,
    ]);
  const found = new Map<string, OwnChannel | null>();
  if (!leads.length) return (): OwnChannel | null => null;
  const rows = await db.telegramChannel.findMany({
    where: {
      workspaceId,
      isActive: true,
      archivedAt: null,
      OR: [
        { inviteLink: { in: spellings } },
        { inviteLinks: { some: { url: { in: spellings } } } },
        ...usernames.map((username) => ({
          username: { equals: username, mode: 'insensitive' as const },
        })),
      ],
    },
    select: {
      id: true,
      title: true,
      photoUrl: true,
      telegramChatId: true,
      username: true,
      inviteLink: true,
      inviteLinks: { where: { url: { in: spellings } }, select: { url: true } },
    },
  });
  for (const row of rows) {
    const channel: OwnChannel = {
      title: row.title,
      photoUrl: row.photoUrl,
      telegramChatId: normalizeTelegramChannelId(row.telegramChatId),
      telegramChannelId: row.id,
    };
    const known = [
      row.username?.toLowerCase(),
      ...[row.inviteLink ?? '', ...row.inviteLinks.map((link) => link.url)].map(
        leadOf,
      ),
    ];
    for (const lead of new Set(known))
      if (lead && !found.has(lead)) found.set(lead, channel);
      else if (lead?.startsWith('+')) found.set(lead, null);
  }
  return (url: string) => found.get(leadOf(url) ?? '') ?? null;
}

type OwnChannel = {
  title: string;
  photoUrl: string | null;
  telegramChatId: string | null;
  telegramChannelId: string;
};

export const findOwnChannel = async (
  db: Pick<PrismaClient, 'telegramChannel'>,
  workspaceId: string,
  url: string,
) => (await findOwnChannels(db, workspaceId, [url]))(url);
