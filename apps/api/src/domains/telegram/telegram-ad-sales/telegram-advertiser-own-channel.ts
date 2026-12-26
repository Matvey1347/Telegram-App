import type { PrismaClient } from '@prisma/client';
import { normalizeClientLink } from '@telegram-system/shared';
import { normalizeTelegramChannelId } from '@api/telegram/shared/imports/telegram-post-url';

/** The code of an invite link, the only part of it anything else is built from. */
export const inviteHashOf = (url: string) =>
  /^t\.me\/\+([\w-]+)$/.exec(normalizeClientLink(url) ?? '')?.[1];

/**
 * The workspace's own channel a client's link leads to. Telegram is never asked.
 * An invite known at two different channels tells nothing about which one it is;
 * a public name belongs to one channel, however many rows we keep about it.
 */
export async function findOwnChannel(
  db: Pick<PrismaClient, 'telegramChannel'>,
  workspaceId: string,
  url: string,
) {
  const link = normalizeClientLink(url) ?? '';
  const invite = inviteHashOf(url);
  const username = /^t\.me\/([a-z][a-z\d_]{3,31})(?:[/?]|$)/.exec(link)?.[1];
  if (!invite && !username) return null;
  const spellings = [
    `https://t.me/+${invite}`,
    `https://t.me/joinchat/${invite}`,
  ];
  const [channel, another] = await db.telegramChannel.findMany({
    where: {
      workspaceId,
      isActive: true,
      archivedAt: null,
      ...(invite
        ? {
            OR: [
              { inviteLink: { in: spellings } },
              { inviteLinks: { some: { url: { in: spellings } } } },
            ],
          }
        : { username: { equals: username, mode: 'insensitive' } }),
    },
    select: { id: true, title: true, photoUrl: true, telegramChatId: true },
    take: 2,
  });
  if (!channel || (invite && another)) return null;
  return {
    title: channel.title,
    photoUrl: channel.photoUrl,
    telegramChatId: normalizeTelegramChannelId(channel.telegramChatId),
    telegramChannelId: channel.id,
  };
}
