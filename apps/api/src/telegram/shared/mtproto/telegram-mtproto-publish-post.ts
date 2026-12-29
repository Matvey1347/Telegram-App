import { Api, type TelegramClient } from 'telegram';
import { getInputMedia } from 'telegram/Utils';
import type { FileLike } from 'telegram/define';
import { hasTelegramMessageMedia } from './telegram-message-media';
import type { TelegramPostMediaItem } from '@telegram-system/shared';
import { normalizeTelegramPostMediaItems } from '@telegram-system/shared';
import { telegramHtmlToGramJsAlbumHtml } from '../markup/telegram-markup';
import { downloadTelegramPublishMotion } from './telegram-mtproto-publish-image';
import { handOverClient } from './telegram-hand-over-client';
import { withTelegramPublicationDeadline } from './telegram-publication-deadline';
import { assertScheduledCancellationAck } from './telegram-scheduled-cancellation-ack';
import {
  classifyTelegramSendFailure,
  watchTelegramSendAttempts,
} from './telegram-mtproto-send-rejection';
import type {
  StoredTelegramChannelReference,
  TelegramScheduledMessage,
} from './telegram-mtproto.client';

export type TelegramPublishPostParams = {
  signal?: AbortSignal;
  apiId: string;
  apiHash: string;
  session: string;
  channelRef?: string;
  channel?: StoredTelegramChannelReference;
  html: string;
  textHtmlParts?: string[];
  scheduleAt?: Date | null;
  captionHtml?: string;
  followupHtmlParts?: string[];
  imageUrls: string[];
  mediaItems?: TelegramPostMediaItem[];
  onUploadProgress?: (progressPercent: number) => void;
  /** Admits the network side effect only after all local/media preparation. */
  beforeSend?: () => Promise<void>;
  /**
   * Another sender can take this post: anything before the publishing request
   * is a definite non-send. Called right before that request.
   */
  handOver?: { beforePublish: () => void };
  replacement?: {
    messageIds: string[];
    requireCancellationAcknowledgement?: boolean;
    previousScheduledAt?: Date;
    validate: (messages: TelegramScheduledMessage[]) => void;
    beforeChange: () => Promise<void>;
    afterCancel?: () => Promise<void>;
  };
};

type ParsedText = { text: string; entities: Api.TypeMessageEntity[] };
export class TelegramPartialScheduleError extends Error {
  readonly scheduledMessageIds: string[];

  constructor(
    ids: string[],
    readonly originalError: unknown,
    readonly cleanupError?: unknown,
  ) {
    super(
      `Telegram scheduled parts require reconciliation: ${ids.join(', ')}; cleanup unconfirmed`,
      { cause: originalError },
    );
    this.scheduledMessageIds = [...ids];
  }
}

type PublishDependencies = {
  create: (
    params: TelegramPublishPostParams,
    signal: AbortSignal,
  ) => Promise<TelegramClient>;
  close: (client: TelegramClient) => Promise<void>;
  resolve: (
    client: TelegramClient,
    channel: StoredTelegramChannelReference,
  ) => Promise<{ entity: unknown; peer: Api.TypeInputPeer }>;
  parse: (html: string) => ParsedText;
  downloadImage: (url: string, index: number) => Promise<FileLike>;
  sendText: (
    client: TelegramClient,
    entity: unknown,
    html: string,
    schedule?: number,
  ) => Promise<{ id: number } | null | undefined>;
  serialize: (
    message: Api.TypeMessage,
    isScheduled: boolean,
  ) => TelegramScheduledMessage;
};

/** Prepare the complete next post before changing any existing native schedule. */
export function publishTelegramPost(
  deps: PublishDependencies,
  params: TelegramPublishPostParams,
) {
  const messageIds: string[] = [];
  // `started`: the first change on Telegram may have happened.
  const progress = { started: false, accepted: false };
  // An accepted part without a message ID cannot be removed by cleanup.
  let unmapped = false;
  return withTelegramPublicationDeadline({
    timeoutMs: 60_000,
    signal: params.signal,
    scheduleAt: params.scheduleAt,
    create: (signal) => deps.create(params, signal),
    close: deps.close,
    run: async (connected, checkpoint) => {
      const settleAttempts = watchTelegramSendAttempts(connected);
      const { handOver } = params;
      const client = handOver
        ? handOverClient(connected, progress, () => {
            checkpoint();
            handOver.beforePublish();
          })
        : connected;
      const resolved = params.channel
        ? await deps.resolve(client, params.channel)
        : null;
      const entity = resolved
        ? resolved.entity
        : await client.getEntity(params.channelRef as string);
      if (entity instanceof Api.Channel && entity.broadcast && !entity.creator && !entity.adminRights?.postMessages)
        throw Object.assign(
          new Error('The selected Telegram account no longer has posting rights'),
          { code: 403, errorMessage: 'CHAT_WRITE_FORBIDDEN' },
        );
      checkpoint();
      const schedule = params.scheduleAt
        ? Math.floor(params.scheduleAt.getTime() / 1000)
        : undefined;
      const mediaItems = normalizeTelegramPostMediaItems(
        params.mediaItems,
        params.imageUrls,
      );
      const captionSourceHtml = params.captionHtml ?? params.html;
      const caption = mediaItems.length
        ? deps.parse(captionSourceHtml)
        : undefined;
      // Validate every rendered text part before cancellation, including parts
      // that will be sent after the media message.
      for (const part of mediaItems.length
        ? (params.followupHtmlParts ?? [])
        : (params.textHtmlParts ?? [params.html]))
        deps.parse(part);
      let files: FileLike[];
      let replacementPeer: Api.TypeInputPeer | undefined;
      if (params.replacement) {
        const ids = params.replacement.messageIds;
        if (
          !params.scheduleAt ||
          !ids.length ||
          new Set(ids).size !== ids.length ||
          ids.some(
            (id) => !/^\d+$/.test(id) || !Number.isSafeInteger(Number(id)),
          )
        )
          throw new Error(
            'Native replacement requires unique scheduled IDs and a future schedule',
          );
        replacementPeer =
          resolved?.peer ?? (await client.getInputEntity(entity as never));
        if (params.replacement.requireCancellationAcknowledgement &&
          (!(entity instanceof Api.Channel) ||
            (!entity.creator && !entity.adminRights?.deleteMessages) ||
            (!entity.creator && !entity.adminRights?.postMessages)))
          throw new Error('The original Telegram sender no longer has replacement permissions');
        const previous = await client.invoke(
          new Api.messages.GetScheduledMessages({
            peer: replacementPeer,
            id: ids.map(Number),
          }),
        );
        checkpoint();
        if (!('messages' in previous))
          throw new Error(
            'Native replacement scheduled messages are unavailable',
          );
        const byId = new Map(
          previous.messages.map((message) => [String(message.id), message]),
        );
        if (
          byId.size !== ids.length ||
          previous.messages.length !== ids.length ||
          ids.some((id) => !byId.has(id))
        )
          throw new Error(
            'Native replacement identity is incomplete; old schedule left unchanged',
          );
        const ordered = ids.map((id) => byId.get(id)!);
        params.replacement.validate(
          ordered.map((message) => deps.serialize(message, true)),
        );
        const oldMedia = ordered.filter(
          (message): message is Api.Message =>
            message instanceof Api.Message && hasTelegramMessageMedia(message.media),
        );
        if (oldMedia.length !== mediaItems.length)
          throw new Error(
            'Native replacement media count differs; old schedule left unchanged',
          );
        files = oldMedia.map((message, index) => {
          const media = message.media;
          const expected = mediaItems[index].kind;
          if (
            !(expected === 'PHOTO'
              ? media instanceof Api.MessageMediaPhoto
              : media instanceof Api.MessageMediaDocument)
          )
            throw new Error(
              'Native replacement media is unsupported; old schedule left unchanged',
            );
          const input = getInputMedia(media);
          if (
            !(
              input instanceof Api.InputMediaPhoto ||
              input instanceof Api.InputMediaDocument
            )
          )
            throw new Error(
              'Native replacement media reference is unavailable',
            );
          return input;
        });
      } else {
        files = await Promise.all(
          mediaItems.map((media, index) =>
            media.kind === 'PHOTO'
              ? deps.downloadImage(media.url, index)
              : downloadTelegramPublishMotion(
                  media.url,
                  index,
                  media.kind,
                  media.fileName,
                ),
          ),
        );
      }
      checkpoint();
      await params.beforeSend?.();
      checkpoint();
      if (params.replacement) {
        progress.started = true;
        await params.replacement.beforeChange();
        checkpoint();
        if (params.replacement.previousScheduledAt && params.replacement.previousScheduledAt <= new Date())
          throw new Error('Original Telegram schedule reached its deadline before cancellation');
        const deletion = await client.invoke(
          new Api.messages.DeleteScheduledMessages({
            peer: replacementPeer!,
            id: params.replacement.messageIds.map(Number),
          }),
        );
        if (params.replacement.requireCancellationAcknowledgement)
          assertScheduledCancellationAck(deletion, replacementPeer!, params.replacement.messageIds);
        await params.replacement.afterCancel?.();
        checkpoint();
      }
      try {
        if (files.length) {
          progress.started = !handOver;
          const peer = entity as Parameters<TelegramClient['sendFile']>[0];
          const result =
            files.length > 1
              ? await client.sendFile(peer, {
                  file: files,
                  caption: captionSourceHtml
                    ? [telegramHtmlToGramJsAlbumHtml(captionSourceHtml)]
                    : [''],
                  parseMode: 'html',
                  scheduleDate: schedule,
                  progressCallback: (progress) =>
                    params.onUploadProgress?.(Math.round(progress * 100)),
                })
              : await client.sendFile(peer, {
                  file: files[0],
                  caption: caption!.text,
                  formattingEntities: caption!.entities,
                  parseMode: false,
                  scheduleDate: schedule,
                  progressCallback: (progress) =>
                    params.onUploadProgress?.(Math.round(progress * 100)),
                });
          progress.accepted = true;
          const sentMessages = (
            Array.isArray(result) ? result : [result]
          ) as Array<{ id?: number }>;
          for (const message of sentMessages)
            if (message?.id != null) messageIds.push(String(message.id));
          unmapped = messageIds.length < files.length;
          for (const part of params.followupHtmlParts ?? []) {
            checkpoint();
            const message = await deps.sendText(client, entity, part, schedule);
            if (message?.id != null) messageIds.push(String(message.id));
            else unmapped ||= message !== null;
          }
        } else {
          for (const part of params.textHtmlParts ?? [params.html]) {
            checkpoint();
            progress.started ||= !handOver;
            const message = await deps.sendText(client, entity, part, schedule);
            // null: an empty part, nothing was requested. An unmapped ID is still sent.
            progress.accepted ||= message !== null;
            if (message?.id != null) messageIds.push(String(message.id));
            else unmapped ||= message !== null;
          }
        }
        return messageIds;
      } catch (error) {
        settleAttempts(error);
        if (schedule && messageIds.length) {
          try {
            checkpoint();
            const peer =
              resolved?.peer ?? (await client.getInputEntity(entity as never));
            checkpoint();
            const deletion = await client.invoke(
              new Api.messages.DeleteScheduledMessages({
                peer,
                id: messageIds.map(Number),
              }),
            );
            assertScheduledCancellationAck(deletion, peer, messageIds);
            messageIds.length = 0;
            progress.accepted = unmapped;
          } catch (cleanupError) {
            throw new TelegramPartialScheduleError(
              messageIds,
              error,
              cleanupError,
            );
          }
        }
        throw error;
      }
    },
  }).catch((error: unknown) => {
    if (
      params.scheduleAt &&
      messageIds.length &&
      !(error instanceof TelegramPartialScheduleError)
    )
      throw new TelegramPartialScheduleError(messageIds, error);
    throw classifyTelegramSendFailure(error, progress);
  });
}
