import { Logger } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { parseTelegramCustomEmojiTokens } from '@api/telegram/shared/markup/telegram-custom-emoji-markup';
import { requiresNativeTelegramRichMessage } from '@api/telegram/shared/markup/telegram-markup';
import type { TelegramManagedPostPremiumEmojiRepairService } from './telegram-managed-post-premium-emoji-repair.service';

/** Longest caption a Premium account may set. */
const PREMIUM_CAPTION_LIMIT = 4096;

type RepairParams = Parameters<
  TelegramManagedPostPremiumEmojiRepairService['restoreCustomEmojiAfterBotDelivery']
>[0];

/**
 * A long photo caption leaves the bot as a Rich Message, which drops premium
 * emoji. A Premium editor turns that same message into an ordinary photo with
 * the full caption. Posts with buttons or rich-only layout stay as they are.
 */
export function richPhotoCaptionRepair(input: {
  prisma: Pick<PrismaClient, 'telegramManagedPost'>;
  repair: TelegramManagedPostPremiumEmojiRepairService;
  postId: string;
  text: string;
  captionHtml: string;
  photoUrl: string;
  hasButtons: boolean;
  target: Pick<
    RepairParams,
    'workspaceId' | 'channelId' | 'channel' | 'sources' | 'messageIds'
  >;
}): (() => Promise<void>) | undefined {
  if (
    input.hasButtons ||
    !parseTelegramCustomEmojiTokens(input.text).length ||
    requiresNativeTelegramRichMessage(input.text)
  )
    return undefined;
  return async () => {
    // An edit saved since delivery owns the message now; never overwrite it
    // with the publication snapshot.
    const unchanged = await input.prisma.telegramManagedPost.count({
      where: {
        id: input.postId,
        publishMode: 'RICH_MESSAGE',
        text: input.text,
      },
    });
    if (!unchanged) {
      Logger.log(
        `Premium emoji repair skipped on post ${input.postId}: the post was edited since delivery`,
        'TelegramRichPhotoCaptionRepair',
      );
      return;
    }
    await input.repair.restoreCustomEmojiAfterBotDelivery({
      ...input.target,
      postId: input.postId,
      text: input.text,
      imageCount: 1,
      publishMode: 'MEDIA_WITH_CAPTION',
      captionHtml: input.captionHtml,
      replacementPhotoUrl: input.photoUrl,
      followupHtmlParts: [],
      textHtmlParts: [],
      onEdited: () =>
        input.prisma.telegramManagedPost.updateMany({
          where: {
            id: input.postId,
            publishMode: 'RICH_MESSAGE',
            text: input.text,
          },
          data: {
            publishMode: 'MEDIA_WITH_CAPTION',
            captionLengthMaxUsed: PREMIUM_CAPTION_LIMIT,
          },
        }),
    });
  };
}
