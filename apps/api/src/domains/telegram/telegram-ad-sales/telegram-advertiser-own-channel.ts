import type { PrismaClient } from '@prisma/client';
import { normalizeClientLink } from '@telegram-system/shared';
import { normalizeTelegramChannelId } from '@api/telegram/shared/imports/telegram-post-url';

/** The workspace's own channel a client's link leads to. Telegram is never asked. */
export async function findOwnChannel(
  db: Pick<PrismaClient, 'telegramChannel'>,
  workspaceId: string,
  url: string,
) {
  const link = normalizeClientLink(url) ?? '';
  const invite = /^t\.me\/\+([\w-]+)$/.exec(link)?.[1];
  const username = /^t\.me\/([a-z][a-z\d_]{3,31})(?:[/?]|$)/.exec(link)?.[1];
  if (!invite && !username) return null;
  const spellings = [
    `https://t.me/+${invite}`,
    `https://t.me/joinchat/${invite}`,
  ];
  const channel = await db.telegramChannel.findFirst({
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
  });
  return (
    channel && {
      title: channel.title,
      photoUrl: channel.photoUrl,
      telegramChatId: normalizeTelegramChannelId(channel.telegramChatId),
      telegramChannelId: channel.id,
    }
  );
}
