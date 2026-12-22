import { Logger } from '@nestjs/common';
import { CHANNEL_AVATAR_EMOJI_ALT } from '@api/telegram/shared/emoji/channel-avatar-emoji-alt';
import type { PrismaService } from '../../../prisma/prisma.service';

const legacyAvatarToken =
  /<tg-emoji emoji-id="(\d+)">📢<\/tg-emoji>|!\[📢\]\(tg:\/\/emoji\?id=(\d+)\)/g;

export async function normalizeChannelAvatarEmojiAlt(
  prisma: Pick<PrismaService, 'channelAvatarEmojiAsset'>,
  markup: string,
) {
  const ids = [
    ...new Set(
      Array.from(
        markup.matchAll(legacyAvatarToken),
        (match) => match[1] ?? match[2],
      ),
    ),
  ];
  if (!ids.length) return markup;

  try {
    const assets = await prisma.channelAvatarEmojiAsset.findMany({
      where: { customEmojiId: { in: ids } },
      select: { customEmojiId: true },
    });
    const avatarIds = new Set(assets.map((asset) => asset.customEmojiId));
    return markup.replace(
      legacyAvatarToken,
      (token, htmlId?: string, storedId?: string) =>
        avatarIds.has(htmlId ?? storedId ?? null)
          ? token.replace('📢', CHANNEL_AVATAR_EMOJI_ALT)
          : token,
    );
  } catch {
    Logger.warn(
      'Unable to resolve channel avatar emoji ALT',
      'ChannelAvatarEmoji',
    );
    return markup;
  }
}
