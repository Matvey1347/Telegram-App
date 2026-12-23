import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { TelegramSourceType } from '@prisma/client';
import { parseTelegramCustomEmojiTokens } from '@api/telegram/shared/markup/telegram-custom-emoji-markup';
import { parseTelegramHtml } from '@api/telegram/shared/markup/telegram-html-parser';
import { telegramHtmlToMtprotoHtml } from '@api/telegram/shared/markup/telegram-markup';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { TelegramChannelAccessService } from './telegram-channel-access.service';

/** Telegram adds these to a sent caption itself; our HTML parser never does. */
const AUTO_DETECTED_ENTITIES = new Set(
  [
    'Hashtag',
    'Cashtag',
    'Mention',
    'Url',
    'Email',
    'Phone',
    'BotCommand',
    'BankCard',
  ].map((name) => `MessageEntity${name}`),
);

/**
 * A caption that still shows its premium emoji on the first read can lose them
 * a moment later, so a matching caption is read again after this pause.
 */
const CONFIRMATION_DELAY_MS = 30_000;

function captionSnapshot(
  text: string,
  entities: Array<{ className: string; getBytes(): Buffer }>,
) {
  return {
    text,
    entities: entities
      .filter((entity) => !AUTO_DETECTED_ENTITIES.has(entity.className))
      .map((entity) => ({
        custom: entity.className === 'MessageEntityCustomEmoji',
        value: entity.getBytes().toString('hex'),
      })),
  };
}

function photoCaptionMatches(
  actual: ReturnType<typeof captionSnapshot>,
  expected: ReturnType<typeof captionSnapshot>,
  allowMissingEmoji: boolean,
) {
  if (actual.text !== expected.text) return false;
  const target = expected.entities.map(({ value }) => value);
  for (const { value } of actual.entities) {
    const index = target.indexOf(value);
    if (index < 0) return false;
    target.splice(index, 1);
  }
  return (
    target.length === 0 ||
    (allowMissingEmoji &&
      target.every((value) =>
        expected.entities.some(
          (entity) => entity.custom && entity.value === value,
        ),
      ))
  );
}

@Injectable()
export class TelegramManagedPostPremiumEmojiRepairService {
  constructor(
    private readonly mtprotoClient: TelegramMtprotoClient,
    private readonly telegramChannelAccessService: TelegramChannelAccessService,
  ) {}

  private waitBeforeConfirmation() {
    return new Promise<void>((resolve) =>
      setTimeout(resolve, CONFIRMATION_DELAY_MS),
    );
  }

  /**
   * Bot API delivery can silently turn custom emoji entities into their Unicode
   * fallback. Keep the Bot-owned message (and thus its inline keyboard), then
   * have a Premium channel editor restore its caption/text entities in place.
   */
  async restoreCustomEmojiAfterBotDelivery(params: {
    text: string | null;
    workspaceId: string;
    /** Only for logs: lets an operator find the post whose repair ran. */
    postId: string;
    channelId: string;
    channel: {
      username: string | null;
      telegramChatId: string | null;
      inviteLink?: string | null;
      telegramAccessHash?: string | null;
    };
    sources: Array<{
      sourceId: string;
      sourceType: TelegramSourceType;
      isPremium?: boolean;
      mtprotoPublishingEnabled?: boolean | null;
      permissions: { canEditMessages: boolean };
    }>;
    messageIds: string[];
    imageCount: number;
    publishMode: string;
    captionHtml: string;
    verifyPhotoCaption?: boolean;
    /** Re-attaches the photo while turning a Rich Message into a caption. */
    replacementPhotoUrl?: string;
    followupHtmlParts: string[];
    textHtmlParts: string[];
  }) {
    if (!parseTelegramCustomEmojiTokens(params.text || '').length) return;

    const premiumEditors = params.sources.filter(
      (source) =>
        source.sourceType === TelegramSourceType.MTPROTO &&
        source.isPremium &&
        source.mtprotoPublishingEnabled !== false &&
        source.permissions.canEditMessages,
    );
    if (!premiumEditors.length) {
      throw new BadRequestException(
        'A connected Premium Telegram account with permission to edit channel messages is required to preserve premium emoji in a bot-published post.',
      );
    }
    let lastError: unknown;
    for (const premiumEditor of premiumEditors) {
      try {
        const account =
          await this.telegramChannelAccessService.connectedAccount(
            params.workspaceId,
            params.channelId,
            premiumEditor.sourceId,
          );
        const access = {
          ...this.telegramChannelAccessService.accountCredentials(account),
          channel: this.telegramChannelAccessService.mtprotoChannelReference(
            params.channel,
          ),
        };
        const expected = params.verifyPhotoCaption
          ? captionSnapshot(
              ...parseTelegramHtml(
                telegramHtmlToMtprotoHtml(params.captionHtml),
              ),
            )
          : null;
        const readCaption = async () => {
          const photo = await this.mtprotoClient.getPublishedPhotoCaption({
            ...access,
            messageId: params.messageIds[0],
          });
          return photo ? captionSnapshot(photo.text, photo.entities) : null;
        };
        if (expected) {
          let current = await readCaption();
          if (!current)
            throw new Error('Telegram did not return the acknowledged photo.');
          // A matching caption still leaves the follow-ups of a split post.
          const followups = params.followupHtmlParts.length > 0;
          if (!followups && photoCaptionMatches(current, expected, false)) {
            await this.waitBeforeConfirmation();
            const confirmed = await readCaption();
            if (!confirmed)
              throw new Error(
                'Telegram did not return the acknowledged photo.',
              );
            if (photoCaptionMatches(confirmed, expected, false)) {
              Logger.log(
                `Premium emoji confirmed on post ${params.postId}: caption of message ${params.messageIds[0]} is unchanged`,
                TelegramManagedPostPremiumEmojiRepairService.name,
              );
              return;
            }
            Logger.warn(
              `Premium emoji lost on post ${params.postId} after delivery: repairing message ${params.messageIds[0]}`,
              TelegramManagedPostPremiumEmojiRepairService.name,
            );
            current = confirmed;
          }
          if (!photoCaptionMatches(current, expected, true)) {
            Logger.warn(
              `Premium emoji repair skipped on post ${params.postId}: the caption of message ${params.messageIds[0]} no longer matches what was sent`,
              TelegramManagedPostPremiumEmojiRepairService.name,
            );
            return;
          }
        }
        const result = await this.mtprotoClient.editPostText({
          ...access,
          messageIds: params.messageIds,
          imageCount: params.imageCount,
          publishMode: params.publishMode,
          replacementPhotoUrl: params.replacementPhotoUrl,
          captionHtml: params.captionHtml,
          followupHtmlParts: params.followupHtmlParts,
          textHtmlParts: params.textHtmlParts,
        });
        if (
          result.updatedCount + result.unchangedCount ===
          params.messageIds.length
        ) {
          if (!expected) return;
          await this.waitBeforeConfirmation();
          const corrected = await readCaption();
          if (corrected && photoCaptionMatches(corrected, expected, false)) {
            Logger.log(
              `Premium emoji repaired on post ${params.postId}: caption of message ${params.messageIds[0]} confirmed after edit`,
              TelegramManagedPostPremiumEmojiRepairService.name,
            );
            return;
          }
        }
        lastError = new Error(
          'Telegram did not confirm every premium emoji repair.',
        );
      } catch (error) {
        lastError = error;
      }
    }
    Logger.warn(
      `Premium emoji repair failed on post ${params.postId}: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
      TelegramManagedPostPremiumEmojiRepairService.name,
    );
    throw lastError instanceof Error
      ? lastError
      : new Error(
          'Telegram could not repair premium emoji with any connected Premium account.',
        );
  }
}
