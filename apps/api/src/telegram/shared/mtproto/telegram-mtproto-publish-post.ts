import {
  validNativeScheduleCheckpoint,
  type TelegramNativeScheduleCheckpoint,
} from './telegram-native-schedule-lineage';
import { assertExpectedTelegramSender } from './telegram-mtproto-expected-identity';
import { Api, type TelegramClient } from 'telegram';
import { getInputMedia } from 'telegram/Utils';
import type { FileLike } from 'telegram/define';
import type { TelegramPostMediaItem } from '@telegram-system/shared';
import { normalizeTelegramPostMediaItems } from '@telegram-system/shared';
import { telegramHtmlToGramJsAlbumHtml } from '../markup/telegram-markup';
import { downloadTelegramPublishMotion } from './telegram-mtproto-publish-image';
import { withTelegramPublicationDeadline } from './telegram-publication-deadline';
import { assertScheduledCancellationAck } from './telegram-scheduled-cancellation-ack';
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
  expectedTelegramUserId?: string;
  html: string;
  textHtmlParts?: string[];
  scheduleAt?: Date | null;
  captionHtml?: string;
  followupHtmlParts?: string[];
  imageUrls: string[];
  mediaItems?: TelegramPostMediaItem[];
  onUploadProgress?: (progressPercent: number) => void;
  /** Admits the network side effect only after all local/media preparation. */
  captureNativeScheduleCheckpoint?: boolean;
  beforeSend?: (checkpoint?: TelegramNativeScheduleCheckpoint) => Promise<void>;
  beforeEachSend?: () => Promise<void>;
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
  const schedule = params.scheduleAt
    ? Math.floor(params.scheduleAt.getTime() / 1000)
    : undefined;
  return withTelegramPublicationDeadline({
    timeoutMs: 60_000,
    signal: params.signal,
    scheduleAt: schedule === undefined ? undefined : new Date(schedule * 1000),
    create: (signal) => deps.create(params, signal),
    close: deps.close,
    run: async (client, checkpoint) => {
      if (params.expectedTelegramUserId)
        await assertExpectedTelegramSender(
          client,
          params.expectedTelegramUserId,
        );
      const resolved = params.channel
        ? await deps.resolve(client, params.channel)
        : null;
      const entity = resolved
        ? resolved.entity
        : await client.getEntity(params.channelRef as string);
      if (entity instanceof Api.Channel && entity.broadcast && !entity.creator && !entity.adminRights?.postMessages)
        throw new Error('The selected Telegram account no longer has posting rights');
      checkpoint();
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
            message instanceof Api.Message && Boolean(message.media),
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
      let nativeCheckpoint: TelegramNativeScheduleCheckpoint | undefined;
      if (params.captureNativeScheduleCheckpoint) {
        const { pts, qts, date, seq } = await client.invoke(
          new Api.updates.GetState(),
        );
        nativeCheckpoint = { pts, qts, date, seq };
        if (!validNativeScheduleCheckpoint(nativeCheckpoint))
          throw new Error(
            'Telegram did not provide a valid native schedule checkpoint',
          );
        checkpoint();
      }
      if (nativeCheckpoint) await params.beforeSend?.(nativeCheckpoint);
      else await params.beforeSend?.();
      checkpoint();
      if (params.replacement) {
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
      const messageIds: string[] = [];
      const send = <T>(work: () => Promise<T>) =>
        withPublicationMutationFence(
          client,
          params.beforeEachSend,
          checkpoint,
          work,
        );
      if (files.length) {
        await params.beforeEachSend?.();
        checkpoint();
        const peer = entity as Parameters<TelegramClient['sendFile']>[0];
        const result =
          files.length > 1
            ? await send(() =>
                client.sendFile(peer, {
                  file: files,
                  caption: captionSourceHtml
                    ? [telegramHtmlToGramJsAlbumHtml(captionSourceHtml)]
                    : [''],
                  parseMode: 'html',
                  scheduleDate: schedule,
                  progressCallback: (progress) =>
                    params.onUploadProgress?.(Math.round(progress * 100)),
                }),
              )
            : await send(() =>
                client.sendFile(peer, {
                  file: files[0],
                  caption: caption!.text,
                  formattingEntities: caption!.entities,
                  parseMode: false,
                  scheduleDate: schedule,
                  progressCallback: (progress) =>
                    params.onUploadProgress?.(Math.round(progress * 100)),
                }),
              );
        const sentMessages = (
          Array.isArray(result) ? result : [result]
        ) as Array<{ id?: number }>;
        for (const message of sentMessages)
          if (message?.id != null) messageIds.push(String(message.id));
        for (const part of params.followupHtmlParts ?? []) {
          checkpoint();
          await params.beforeEachSend?.();
          checkpoint();
          const message = await send(() =>
            deps.sendText(client, entity, part, schedule),
          );
          if (message?.id != null) messageIds.push(String(message.id));
        }
      } else {
        for (const part of params.textHtmlParts ?? [params.html]) {
          checkpoint();
          await params.beforeEachSend?.();
          checkpoint();
          const message = await send(() =>
            deps.sendText(client, entity, part, schedule),
          );
          if (message?.id != null) messageIds.push(String(message.id));
        }
      }
      return messageIds;
    },
  });
}

/** GramJS/teleproto uploads and resolves the peer inside sendFile before its
 * final invoke. Fence only the actual publish RPC on this owned connection. */
async function withPublicationMutationFence<T>(
  client: TelegramClient,
  fence: (() => Promise<void>) | undefined,
  checkpoint: () => void,
  work: () => Promise<T>,
) {
  if (!fence) return work();
  const previous = Object.getOwnPropertyDescriptor(client, 'invoke');
  const invoke = client.invoke.bind(client) as TelegramClient['invoke'];
  client.invoke = async <R extends Api.AnyRequest>(
    request: R,
    dcId?: number,
  ) => {
    if (
      request instanceof Api.messages.SendMessage ||
      request instanceof Api.messages.SendMedia ||
      request instanceof Api.messages.SendMultiMedia
    ) {
      checkpoint();
      await fence();
      checkpoint();
    }
    return invoke(request, dcId);
  };
  try {
    return await work();
  } finally {
    if (previous) Object.defineProperty(client, 'invoke', previous);
    else Reflect.deleteProperty(client, 'invoke');
  }
}
