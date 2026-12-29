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

function keepsPremiumEmoji(
  actual: ReturnType<typeof captionSnapshot>,
  expected: ReturnType<typeof captionSnapshot>,
) {
  return expected.entities.every(
    ({ custom, value }) =>
      !custom || actual.entities.some((entity) => entity.value === value),
  );
}

/** Messages the repair edits that carry premium emoji. */
function premiumEmojiTargets(params: {
  messageIds: string[];
  imageCount: number;
  captionHtml: string;
  followupHtmlParts: string[];
  textHtmlParts: string[];
}) {
  return params.messageIds
    .map((messageId, index) => {
      let html: string | undefined = params.textHtmlParts[index];
      if (params.imageCount > 0)
        html =
          index === 0
            ? params.captionHtml
            : params.followupHtmlParts[index - params.imageCount];
      return { messageId, html: html ?? '' };
    })
    .filter(({ html }) => html.includes('<tg-emoji '))
    .map(({ messageId, html }) => ({
      messageId,
      html,
      expected: captionSnapshot(
        ...parseTelegramHtml(telegramHtmlToMtprotoHtml(html)),
      ),
    }));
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
    /** Set when a request waits for the edit: log it, but do not re-read. */
    skipDelayedConfirmation?: boolean;
    /** Runs once Telegram accepted the edit, before the delayed re-read. */
    onEdited?: () => Promise<unknown>;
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
    // An album keeps one caption, so its other images are never edited.
    const editedCount =
      params.messageIds.length - Math.max(params.imageCount - 1, 0);
    let lastError: unknown;
    // Shared by all accounts: a sent edit may be partly applied even when it
    // fails, and only one repeat follows an accepted edit.
    let editSent = false;
    let acceptedEdits = 0;
    let editReported = false;
    const reportEdit = async () => {
      if (editReported) return;
      editReported = true;
      await params.onEdited?.();
    };
    editors: for (const premiumEditor of premiumEditors) {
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
        const readMessage = async (messageId: string, allowText = false) => {
          const message = await this.mtprotoClient.getPublishedPhotoCaption({
            ...access,
            messageId,
            allowText,
            includeRichType: true,
          });
          return message && (allowText || !message.isRich)
            ? captionSnapshot(message.text, message.entities)
            : null;
        };
        const readCaption = () => readMessage(params.messageIds[0]);
        const edit = async () => {
          editSent = true;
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
          if (result.updatedCount + result.unchangedCount !== editedCount)
            throw new Error(
              'Telegram did not confirm every premium emoji repair.',
            );
          acceptedEdits += 1;
          if (params.replacementPhotoUrl && !(await readCaption())) {
            await this.waitBeforeConfirmation();
            if (!(await readCaption()))
              throw new Error(
                'Telegram did not confirm conversion to a photo caption.',
              );
          }
          await reportEdit();
        };
        if (expected && !editSent) {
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
              Logger.warn(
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
        // Once an edit was sent, a later account only touches parts it has
        // read as unchanged. A Rich Message that is still not a photo has to be
        // converted as a whole.
        if (
          !editSent ||
          params.skipDelayedConfirmation ||
          (params.replacementPhotoUrl && !(await readCaption()))
        )
          await edit();
        if (params.skipDelayedConfirmation) {
          Logger.warn(
            `Premium emoji restored by edit on post ${params.postId}`,
            TelegramManagedPostPremiumEmojiRepairService.name,
          );
          return;
        }
        const targets = premiumEmojiTargets(params);
        for (let attempt = 1; attempt <= 2; attempt += 1) {
          await this.waitBeforeConfirmation();
          const lost: typeof targets = [];
          const changed: string[] = [];
          for (const target of targets) {
            const actual = await readMessage(target.messageId, true);
            if (!actual)
              throw new Error('Telegram did not return the edited message.');
            if (keepsPremiumEmoji(actual, target.expected)) continue;
            // Someone else's newer edit must not be overwritten.
            if (photoCaptionMatches(actual, target.expected, true))
              lost.push(target);
            else changed.push(target.messageId);
          }
          if (!lost.length && !changed.length) {
            await reportEdit();
            Logger.warn(
              `Premium emoji confirmed on post ${params.postId} after edit: message ${targets.map(({ messageId }) => messageId).join(', ')}`,
              TelegramManagedPostPremiumEmojiRepairService.name,
            );
            return;
          }
          if (changed.length)
            Logger.warn(
              `Premium emoji repair skipped on post ${params.postId}: message ${changed.join(', ')} changed after the edit`,
              TelegramManagedPostPremiumEmojiRepairService.name,
            );
          lastError = new Error(
            'Telegram did not confirm every premium emoji repair.',
          );
          if (!lost.length) break editors;
          if (attempt === 2 || acceptedEdits >= 2) break;
          const lostIds = lost.map(({ messageId }) => messageId);
          Logger.warn(
            `Premium emoji lost on post ${params.postId} after edit: repairing message ${lostIds.join(', ')} again`,
            TelegramManagedPostPremiumEmojiRepairService.name,
          );
          // Only the parts that still read as sent; the others stay untouched.
          await this.mtprotoClient.editPostText({
            ...access,
            messageIds: lostIds,
            imageCount: 0,
            publishMode: params.publishMode,
            textHtmlParts: lost.map(({ html }) => html),
          });
          acceptedEdits += 1;
        }
      } catch (error) {
        lastError = error;
        // A sent conversion may have raced a later edit even if its answer was
        // lost. Never send the publication snapshot through another account.
        if (params.replacementPhotoUrl && editSent) break;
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
