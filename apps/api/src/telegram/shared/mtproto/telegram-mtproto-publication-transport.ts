import { scheduledCancellationSnapshot } from './telegram-scheduled-cancellation-identity';
import { hasTelegramMessageMedia } from './telegram-message-media';
import {
  assertScheduledCancellationAck,
  assertOperatorScheduledWithdrawalAck,
  ScheduledCancellationRejected,
} from './telegram-scheduled-cancellation-ack';
import {
  publishTelegramPost,
  type TelegramPublishPostParams,
} from './telegram-mtproto-publish-post';
import { completeTelegramScheduledMessages } from './telegram-history-cutoff';
import {
  withTelegramPublicationDeadline,
  withTelegramReadDeadline,
} from './telegram-publication-deadline';
import { BadRequestException } from '@nestjs/common';
import { Api, TelegramClient } from 'telegram';
import { ChatAdminRequiredError } from 'telegram/errors';
import { returnBigInt } from 'telegram/Helpers';
import { HTMLParser } from 'telegram/extensions/html';
import { telegramCaptionIdentity } from '@api/telegram/shared/markup/telegram-caption-identity';
import { telegramHtmlToMtprotoHtml } from '@api/telegram/shared/markup/telegram-markup';
import {
  convertTelegramPublishImageWithSips,
  downloadTelegramPublishImage,
} from '@api/telegram/shared/mtproto/telegram-mtproto-publish-image';
import {
  type StoredTelegramChannelReference,
  type TelegramScheduledMessage,
  type TelegramOperatorScheduledWithdrawal,
  type TelegramManagedPostHistory,
} from './telegram-mtproto-client-types';
import type { TelegramMtprotoClient } from './telegram-mtproto.client';

type Dependencies = {
  closeClient: TelegramMtprotoClient['closeClient'];
  createClient: TelegramMtprotoClient['createClient'];
  getChannelMessagesFromCutoff: TelegramMtprotoClient['getChannelMessagesFromCutoff'];
  resolveStoredChannel: TelegramMtprotoClient['resolveStoredChannel'];
  telegramMetadataTimeoutMs: TelegramMtprotoClient['telegramMetadataTimeoutMs'];
  telegramResolveTimeoutMs: TelegramMtprotoClient['telegramResolveTimeoutMs'];
  toTelegramDate: TelegramMtprotoClient['toTelegramDate'];
  withTimeout: TelegramMtprotoClient['withTimeout'];
  downloadPublishImage: TelegramMtprotoClient['downloadPublishImage'];
  convertImageBufferWithSips: TelegramMtprotoClient['convertImageBufferWithSips'];
};

export class TelegramMtprotoPublicationTransport {
  constructor(private readonly context: Dependencies) {}

  private parseMtprotoHtml(html: string) {
    const [text, entities] = HTMLParser.parse(telegramHtmlToMtprotoHtml(html));
    return { text, entities };
  }

  private isMessageNotModifiedError(error: unknown) {
    const message = String(
      (error as { errorMessage?: string | null })?.errorMessage ||
        (error as { message?: string | null })?.message ||
        '',
    ).toUpperCase();
    return message.includes('MESSAGE_NOT_MODIFIED');
  }

  private async sendTextMessageWithEntities(
    client: TelegramClient,
    entity: unknown,
    html: string,
    schedule?: number,
  ) {
    const { text, entities } = this.parseMtprotoHtml(html);
    if (!text) return null;
    const peer = await client.getInputEntity(entity as never);
    const request = new Api.messages.SendMessage({
      peer,
      message: text,
      entities,
      scheduleDate: schedule,
    });
    const result = await client.invoke(request);
    return (
      client as unknown as {
        _getResponseMessage: (
          request: Api.messages.SendMessage,
          result: unknown,
          inputChat: unknown,
        ) => Api.Message | undefined;
      }
    )._getResponseMessage(request, result, peer);
  }

  private async editMessageWithEntities(
    client: TelegramClient,
    peerRef: unknown,
    messageId: string | number,
    html: string,
    scheduleAt?: Date | null,
    photoUrl?: string,
  ) {
    const { text, entities } = this.parseMtprotoHtml(html);
    try {
      await client.invoke(
        new Api.messages.EditMessage({
          peer: await client.getInputEntity(peerRef as never),
          id: Number(messageId),
          message: text,
          entities,
          media: photoUrl
            ? new Api.InputMediaPhotoExternal({ url: photoUrl })
            : undefined,
          scheduleDate: scheduleAt
            ? Math.floor(scheduleAt.getTime() / 1000)
            : undefined,
        }),
      );
      return true;
    } catch (error) {
      if (this.isMessageNotModifiedError(error)) return false;
      throw error;
    }
  }

  publishPost(params: TelegramPublishPostParams) {
    return publishTelegramPost(
      {
        create: (credentials, signal) =>
          this.context.createClient(credentials, signal),
        close: (client) => this.context.closeClient(client),
        resolve: (client, channel) =>
          this.context.resolveStoredChannel(client, channel),
        parse: (html) => this.parseMtprotoHtml(html),
        downloadImage: (url, index) =>
          this.context.downloadPublishImage(url, index),
        sendText: (client, entity, html, schedule) =>
          this.sendTextMessageWithEntities(client, entity, html, schedule),
        serialize: (message, isScheduled) =>
          this.serializeManagedPostMessage(message, isScheduled),
      },
      params,
    );
  }

  async editPostText(params: {
    apiId: string;
    apiHash: string;
    session: string;
    channelRef?: string;
    channel?: StoredTelegramChannelReference;
    messageIds: string[];
    imageCount: number;
    publishMode: string | null | undefined;
    captionHtml?: string;
    followupHtmlParts?: string[];
    textHtmlParts?: string[];
    scheduleAt?: Date | null;
    replacementPhotoUrl?: string;
  }) {
    const client = await this.context.createClient(params);
    let updatedCount = 0;
    let unchangedCount = 0;
    try {
      const resolved = params.channel
        ? await this.context.resolveStoredChannel(client, params.channel)
        : null;
      if (
        resolved &&
        !resolved.channel.isCreator &&
        !resolved.channel.adminRights?.editMessages
      )
        throw new BadRequestException(
          'The selected Telegram account no longer has edit rights.',
        );
      const peerRef = resolved?.entity || params.channelRef;
      const mediaMessageIds = params.messageIds.slice(0, params.imageCount);
      const followupMessageIds = params.messageIds.slice(params.imageCount);
      if (params.imageCount > 0) {
        const captionUpdated = await this.editMessageWithEntities(
          client,
          peerRef,
          mediaMessageIds[0],
          params.captionHtml ?? '',
          params.scheduleAt,
          params.replacementPhotoUrl,
        );
        if (captionUpdated) updatedCount += 1;
        else unchangedCount += 1;
        for (let index = 0; index < followupMessageIds.length; index += 1) {
          const messageUpdated = await this.editMessageWithEntities(
            client,
            peerRef,
            followupMessageIds[index],
            params.followupHtmlParts?.[index] ?? '',
            params.scheduleAt,
          );
          if (messageUpdated) updatedCount += 1;
          else unchangedCount += 1;
        }
        return { updatedCount, unchangedCount };
      }
      for (let index = 0; index < params.messageIds.length; index += 1) {
        const messageUpdated = await this.editMessageWithEntities(
          client,
          peerRef,
          params.messageIds[index],
          params.textHtmlParts?.[index] ?? '',
          params.scheduleAt,
        );
        if (messageUpdated) updatedCount += 1;
        else unchangedCount += 1;
      }
      return { updatedCount, unchangedCount };
    } finally {
      await this.context.closeClient(client);
    }
  }

  async editPostPhotos(params: {
    apiId: string;
    apiHash: string;
    session: string;
    channelRef?: string;
    channel?: StoredTelegramChannelReference;
    messageIds: string[];
    imageUrls: string[];
    scheduleAt?: Date | null;
  }) {
    if (params.messageIds.length !== params.imageUrls.length) {
      throw new Error(
        'Telegram media replacement requires the same number of image messages',
      );
    }
    const client = await this.context.createClient(params);
    try {
      const resolved = params.channel
        ? await this.context.resolveStoredChannel(client, params.channel)
        : null;
      if (
        resolved &&
        !resolved.channel.isCreator &&
        !resolved.channel.adminRights?.editMessages
      )
        throw new BadRequestException(
          'The selected Telegram account no longer has edit rights.',
        );
      const peer = await client.getInputEntity(
        (resolved?.entity || params.channelRef) as never,
      );
      for (let index = 0; index < params.imageUrls.length; index += 1) {
        const file = await client.uploadFile({
          file: await this.context.downloadPublishImage(
            params.imageUrls[index],
            index,
          ),
          workers: 1,
        });
        await client.invoke(
          new Api.messages.EditMessage({
            peer,
            id: Number(params.messageIds[index]),
            media: new Api.InputMediaUploadedPhoto({ file }),
            scheduleDate: params.scheduleAt
              ? Math.floor(params.scheduleAt.getTime() / 1000)
              : undefined,
          }),
        );
      }
    } finally {
      await this.context.closeClient(client);
    }
  }

  convertImageBufferWithSips(buffer: Buffer, contentType: string) {
    return convertTelegramPublishImageWithSips(buffer, contentType);
  }

  downloadPublishImage(url: string, index: number) {
    return downloadTelegramPublishImage(url, index, (buffer, contentType) =>
      this.context.convertImageBufferWithSips(buffer, contentType),
    );
  }

  async deleteScheduledPost(params: {
    apiId: string;
    apiHash: string;
    session: string;
    channelRef?: string;
    channel?: StoredTelegramChannelReference;
    messageIds: string[];
    scheduleAt?: Date;
    beforeDelete?: () => Promise<void>;
    verifyBeforeDelete?: (queue: TelegramScheduledMessage[]) => void;
    operatorWithdrawal?: TelegramOperatorScheduledWithdrawal;
  }) {
    const handoff =
      params.operatorWithdrawal && !params.operatorWithdrawal.expiredDuplicate
        ? 'operator-withdrawal'
        : undefined;
    return withTelegramPublicationDeadline({
      timeoutMs: 60_000,
      scheduleAt: params.scheduleAt,
      create: (signal) => {
        if (handoff)
          return this.context.createClient(params, signal, true, handoff);
        return params.beforeDelete || params.operatorWithdrawal
          ? this.context.createClient(params, signal, true)
          : this.context.createClient(params, signal);
      },
      close: (client) => this.context.closeClient(client),
      run: async (client, checkpoint) => {
        const resolved = params.channel
          ? await this.context.resolveStoredChannel(client, params.channel)
          : null;
        const peer =
          resolved?.peer ||
          (await client.getInputEntity(params.channelRef as string));
        const duplicate = params.operatorWithdrawal?.expiredDuplicate;
        const verifyPublished = async () => {
          if (!duplicate || !resolved) return;
          duplicate.verifyPublished(await this.readPublishedIdentity(
            client, resolved, duplicate.publishedId,
          ));
          checkpoint();
        };
        if (params.operatorWithdrawal) {
          const user = await client.getMe();
          const deadlineVerified = duplicate
            ? !params.scheduleAt && Number.isFinite(duplicate.scheduledAt.getTime()) &&
              duplicate.scheduledAt.getTime() <= Date.now() && params.messageIds.length === 1 &&
              /^[1-9]\d{0,9}$/.test(duplicate.publishedId) &&
              Number(duplicate.publishedId) <= 2_147_483_647 && !params.messageIds.includes(duplicate.publishedId)
            : Boolean(params.scheduleAt);
          if (!params.verifyBeforeDelete || !deadlineVerified ||
              !resolved || !(user instanceof Api.User) ||
              user.id.toString() !== params.operatorWithdrawal.telegramUserId ||
              (!resolved.channel.isCreator && !resolved.channel.adminRights?.deleteMessages)) {
            throw new Error('The original Telegram administrator could not be verified.');
          }
        }
        checkpoint();
        if (params.beforeDelete) {
          await params.beforeDelete();
          checkpoint();
        }
        await verifyPublished();
        if (params.verifyBeforeDelete) {
          const queue = await this.readScheduledHistory(
            client,
            peer,
            params.messageIds,
          );
          params.verifyBeforeDelete(queue);
          checkpoint();
        }
        if (params.operatorWithdrawal) {
          await params.operatorWithdrawal.markDispatching();
          try {
            checkpoint();
          } catch (error) {
            // Only the live CAS winner can prove it stopped before calling Telegram.
            await params.operatorWithdrawal.recordNotDispatched();
            throw error;
          }
        }
        let result: Api.TypeUpdates;
        try {
          result = await client.invoke(
            new Api.messages.DeleteScheduledMessages({
              peer,
              id: params.messageIds.map(Number).filter(Number.isFinite),
            }),
          );
        } catch (error) {
          // A channel-wide permission rejection proves this deletion did not run.
          if ((params.beforeDelete || params.operatorWithdrawal) && error instanceof ChatAdminRequiredError)
            throw new ScheduledCancellationRejected();
          throw error;
        }
        if (params.operatorWithdrawal) {
          assertOperatorScheduledWithdrawalAck(result, peer, params.messageIds);
          await params.operatorWithdrawal.recordDeletionAck();
          checkpoint();
          const queue = await this.readScheduledHistory(client, peer);
          if (queue.some((message) => params.messageIds.includes(message.id)))
            throw new Error('Telegram still lists an original scheduled ID after deletion.');
          checkpoint();
          await verifyPublished();
        } else if (params.scheduleAt)
          assertScheduledCancellationAck(
            result,
            peer,
            params.messageIds,
            Boolean(params.beforeDelete),
          );
      },
    });
  }

  /**
   * `keep` is asked right before every deletion request, the retry included, and
   * answers which messages may still go. Returns the messages that are gone.
   */
  async deletePublishedMessages(params: {
    apiId: string;
    apiHash: string;
    session: string;
    channelRef?: string;
    channel?: StoredTelegramChannelReference;
    messageIds: string[];
    keep?: (messageIds: string[]) => Promise<string[]>;
  }): Promise<string[]> {
    const client = await this.context.createClient(params);
    try {
      const deleteFrom = async (channel?: StoredTelegramChannelReference) => {
        const resolved = channel ? await this.context.resolveStoredChannel(client, channel) : null;
        if (resolved && !resolved.channel.isCreator && !resolved.channel.adminRights?.deleteMessages) {
          throw new BadRequestException('The selected Telegram account no longer has delete rights.');
        }
        const peer = resolved?.peer ?? await client.getInputEntity(params.channelRef as string);
        const messageIds = params.keep
          ? await params.keep(params.messageIds)
          : params.messageIds;
        if (!messageIds.length) return [];
        await client.invoke(new Api.channels.DeleteMessages({
          channel: peer,
          id: messageIds.map(Number).filter(Number.isFinite),
        }));
        return messageIds;
      };
      try {
        return await deleteFrom(params.channel);
      } catch (error) {
        // The API explicitly rejected the peer. Resolve the same channel for
        // this account before a single retry with the exact same message IDs.
        if (!params.channel?.telegramAccessHash || (error as { errorMessage?: string })?.errorMessage !== 'CHANNEL_INVALID')
          throw error;
        return await deleteFrom({ ...params.channel, telegramAccessHash: null });
      }
    } finally {
      await this.context.closeClient(client);
    }
  }

  async getPublishedPhotoCaption(params: {
    apiId: string;
    apiHash: string;
    session: string;
    channel: StoredTelegramChannelReference;
    messageId: string;
    allowText?: boolean;
  }) {
    const id = Number(params.messageId);
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    return withTelegramReadDeadline({
      timeoutMs: 30_000,
      label: 'Telegram acknowledged photo lookup',
      create: (signal) => this.context.createClient(params, signal),
      close: (client) => this.context.closeClient(client),
      run: async (client) => {
        const { entity } = await this.context.resolveStoredChannel(client, params.channel);
        const [message] = await client.getMessages(entity, { ids: [id] });
        if (message?.id !== id || !(params.allowText || message.media instanceof Api.MessageMediaPhoto))
          return null;
        return { text: message.message, entities: message.entities ?? [] };
      },
    });
  }

  getPublishedIdentity(params: {
    apiId: string;
    apiHash: string;
    session: string;
    channel: StoredTelegramChannelReference;
    messageId: string;
  }) {
    return withTelegramReadDeadline({
      timeoutMs: 30_000,
      label: 'Telegram published-copy identity lookup',
      create: (signal) => this.context.createClient(params, signal),
      close: (client) => this.context.closeClient(client),
      run: async (client) => this.readPublishedIdentity(
        client, await this.context.resolveStoredChannel(client, params.channel), params.messageId,
      ),
    });
  }

  /**
   * Published messages of any age containing every word of `query`. Telegram
   * filters them, so the whole channel is covered without walking its history.
   */
  searchPublishedMessages(params: {
    apiId: string;
    apiHash: string;
    session: string;
    channel: StoredTelegramChannelReference;
    query: string;
  }): Promise<{ complete: boolean; messages: TelegramScheduledMessage[] }> {
    const limit = 500;
    return withTelegramReadDeadline({
      timeoutMs: 60_000,
      label: 'Telegram published-copy search',
      create: (signal) => this.context.createClient(params, signal),
      close: (client) => this.context.closeClient(client),
      run: async (client) => {
        const { entity } = await this.context.resolveStoredChannel(
          client,
          params.channel,
        );
        const found = await client.getMessages(entity, {
          search: params.query,
          limit,
        });
        return {
          complete: found.length < limit && found.length === found.total,
          messages: found.map((message) =>
            this.serializeManagedPostMessage(message, false),
          ),
        };
      },
    });
  }

  private async readPublishedIdentity(
    client: TelegramClient,
    { peer, entity }: Awaited<ReturnType<Dependencies['resolveStoredChannel']>>,
    id: string,
  ): Promise<TelegramScheduledMessage> {
    const [message, ...extra] = await client.getMessages(entity, { ids: [Number(id)] });
    const snapshot = scheduledCancellationSnapshot(message, peer);
    if (!snapshot || String(message.id) !== id || extra.length)
      throw new Error('The distinct published message has no supported exact identity.');
    return {
      ...this.serializeManagedPostMessage(message, false),
      cancellationIdentity: snapshot.identity,
      cancellationContentIdentity: snapshot.contentIdentity,
      hasReplyMarkup: Boolean(message.replyMarkup),
      captionIdentity: telegramCaptionIdentity(
        message.message || '',
        message.entities ?? [],
      ),
    };
  }

  async getManagedPostMessages(params: {
    apiId: string;
    apiHash: string;
    session: string;
    channelRef?: string;
    channel?: StoredTelegramChannelReference;
    publishedMessageIds: string[];
    scheduledMessageIds: string[];
    recentPublishedFrom?: Date;
    recentPublishedUntil?: Date;
    /** Also reads the whole queue of this sender, without resolving the channel again. */
    scheduledQueueSender?: string;
  }): Promise<TelegramManagedPostHistory> {
    return withTelegramReadDeadline({
      timeoutMs: 60_000,
      label: 'Telegram managed-post reconciliation read',
      create: (signal) => this.context.createClient(params, signal),
      close: (client) => this.context.closeClient(client),
      run: async (client) => {
        const sender = params.scheduledQueueSender;
        if (sender) await this.assertSender(client, sender);
        const resolved = params.channel
          ? await this.context.resolveStoredChannel(client, params.channel, Boolean(sender))
          : null;
        if (sender) this.assertPostingRights(resolved);
        const entity = resolved
          ? resolved.entity
          : await this.context.withTimeout(
              client.getEntity(params.channelRef as string),
              this.context.telegramResolveTimeoutMs,
              'Telegram managed-post channel lookup',
            );
        const peer =
          resolved?.peer ||
          (await this.context.withTimeout(
            client.getInputEntity(params.channelRef as string),
            this.context.telegramResolveTimeoutMs,
            'Telegram managed-post peer lookup',
          ));
        const publishedIds = params.publishedMessageIds
          .map(Number)
          .filter(Number.isFinite);
        const scheduledIds = params.scheduledMessageIds
          .map(Number)
          .filter(Number.isFinite);
        const published = publishedIds.length
          ? await this.context.withTimeout(
              client.getMessages(entity, { ids: publishedIds }),
              this.context.telegramMetadataTimeoutMs,
              'Telegram managed-post identity lookup',
            )
          : [];
        let recentPublishedComplete = false;
        const recentPublished = params.recentPublishedFrom
          ? await this.context.getChannelMessagesFromCutoff(client, entity, {
              postLimit: 500,
              postsFrom: params.recentPublishedFrom,
              beforeDate: params.recentPublishedUntil,
              onComplete: (complete) => {
                recentPublishedComplete = complete;
              },
            })
          : await this.context.withTimeout(
              client.getMessages(entity, { limit: 200 }),
              this.context.telegramMetadataTimeoutMs,
              'Telegram recent-post identity lookup',
            );
        const scheduledResult = scheduledIds.length
          ? await this.context.withTimeout(
              client.invoke(
                new Api.messages.GetScheduledMessages({
                  peer,
                  id: scheduledIds,
                }),
              ),
              this.context.telegramMetadataTimeoutMs,
              'Telegram scheduled-message identity lookup',
            )
          : null;
        const scheduled = Array.isArray((scheduledResult as any)?.messages)
          ? (scheduledResult as any).messages
          : [];
        let scheduledLookupComplete = false;
        if (scheduledResult) {
          try {
            completeTelegramScheduledMessages(scheduledResult);
            scheduledLookupComplete = true;
          } catch {
            // Partial results still preserve positive publication evidence.
          }
        }
        const serialize = (message: any, isScheduled: boolean) =>
          this.serializeManagedPostMessage(message, isScheduled);
        return {
          published: (published as any[])
            .filter((message) => message?.id && message?.date)
            .map((message) => serialize(message, false)),
          recentPublishedComplete,
          scheduledLookupComplete,
          recentPublished: recentPublished
            .filter((message) => message?.id && message?.date)
            .map((message) => serialize(message, false)),
          scheduled: (scheduled as any[])
            .filter((message) => message?.id && message?.date)
            .map((message) => serialize(message, true)),
          ...(sender && {
            scheduledQueue: await this.readScheduledHistory(client, peer),
          }),
        };
      },
    });
  }

  async getScheduledHistory(params: {
    apiId: string;
    apiHash: string;
    session: string;
    channelRef?: string;
    channel?: StoredTelegramChannelReference;
    requireDeletionAccess?: boolean;
    expectedTelegramUserId?: string;
    cancellationIdentityForIds?: readonly string[];
    requirePostingAccess?: boolean;
  }): Promise<TelegramScheduledMessage[]> {
    return withTelegramReadDeadline({
      timeoutMs: this.context.telegramMetadataTimeoutMs,
      label: 'Telegram scheduled-history lookup',
      create: (signal) => this.context.createClient(params, signal),
      close: (client) => this.context.closeClient(client),
      run: async (client) => {
        if (params.expectedTelegramUserId)
          await this.assertSender(client, params.expectedTelegramUserId);
        const resolved = params.channel
          ? await this.context.resolveStoredChannel(client, params.channel)
          : null;
        if (params.requirePostingAccess) this.assertPostingRights(resolved);
        if (
          params.requireDeletionAccess &&
          !resolved?.channel.isCreator &&
          !resolved?.channel.adminRights?.deleteMessages
        )
          throw new BadRequestException(
            'The pinned Telegram account no longer has deletion rights.',
          );
        const peer =
          resolved?.peer ||
          (await client.getInputEntity(params.channelRef as string));
        return this.readScheduledHistory(
          client,
          peer,
          params.cancellationIdentityForIds,
        );
      },
    });
  }

  private async assertSender(client: TelegramClient, telegramUserId: string) {
    const user = await client.getMe();
    if (!(user instanceof Api.User) || user.id.toString() !== telegramUserId)
      throw new Error('The original Telegram account could not be verified.');
  }

  private assertPostingRights(
    resolved: Awaited<ReturnType<Dependencies['resolveStoredChannel']>> | null,
  ) {
    if (!resolved?.channel.isCreator && !resolved?.channel.adminRights?.postMessages)
      throw new BadRequestException('The selected Telegram account no longer has posting rights.');
  }

  private async readScheduledHistory(
    client: TelegramClient,
    peer: Api.TypeInputPeer,
    cancellationIdentityForIds?: readonly string[],
  ) {
    const result = await client.invoke(
      new Api.messages.GetScheduledHistory({ peer, hash: returnBigInt(0) }),
    );
    const identityIds =
      cancellationIdentityForIds && new Set(cancellationIdentityForIds);
    return completeTelegramScheduledMessages(result).map((message) => {
      const scheduled = this.serializeManagedPostMessage(message, true);
      if (identityIds?.has(scheduled.id)) {
        const snapshot = scheduledCancellationSnapshot(message, peer);
        scheduled.cancellationIdentity = snapshot?.identity;
        scheduled.cancellationContentIdentity = snapshot?.contentIdentity;
        scheduled.cancellationPayload = snapshot?.payload;
      }
      return scheduled;
    });
  }

  async getScheduledMessagesByIds(params: {
    apiId: string;
    apiHash: string;
    session: string;
    channelRef?: string;
    channel?: StoredTelegramChannelReference;
    messageIds: string[];
    requireCompleteResponse?: boolean;
  }): Promise<TelegramScheduledMessage[]> {
    const messageIds = [...new Set(params.messageIds)]
      .map(Number)
      .filter(Number.isSafeInteger);
    if (!messageIds.length) return [];
    return withTelegramReadDeadline({
      // This lookup opens an MTProto session and can be slower than other
      // metadata reads on production accounts. Keep the deadline scoped to
      // this operation; callers also limit each request to a small ID batch.
      timeoutMs: Math.max(this.context.telegramMetadataTimeoutMs, 30_000),
      label: 'Telegram scheduled-message lookup',
      create: (signal) => this.context.createClient(params, signal),
      close: (client) => this.context.closeClient(client),
      run: async (client) => {
        const resolved = params.channel
          ? await this.context.resolveStoredChannel(client, params.channel, params.requireCompleteResponse === true)
          : null;
        const peer =
          resolved?.peer ||
          (await client.getInputEntity(params.channelRef as string));
        const result = await client.invoke(
          new Api.messages.GetScheduledMessages({ peer, id: messageIds }),
        );
        if (params.requireCompleteResponse) {
          return completeTelegramScheduledMessages(result).flatMap((message) => {
            if (message instanceof Api.MessageEmpty) return [];
            if (!(message instanceof Api.Message) || !messageIds.includes(message.id)) {
              throw new Error('Telegram returned an unexpected scheduled message');
            }
            return [this.serializeManagedPostMessage(message, true)];
          });
        }
        const messages = Array.isArray((result as any)?.messages)
          ? (result as any).messages
          : [];
        return (
          messages
            // Telegram omits `date` on scheduled messages.getScheduledMessages
            // results in GramJS. Reconciliation relies on the stored message ID.
            .filter((message) => message?.id != null)
            .map((message) => this.serializeManagedPostMessage(message, true))
        );
      },
    });
  }

  private serializeManagedPostMessage(
    message: any,
    isScheduled: boolean,
  ): TelegramScheduledMessage & { isScheduled: boolean } {
    return {
      id: String(message.id),
      text: String(message.message || ''),
      html: HTMLParser.unparse(
        String(message.message || ''),
        message.entities || [],
      ),
      date: this.context.toTelegramDate(message.date)?.toISOString() ?? null,
      isScheduled,
      hasMedia: hasTelegramMessageMedia(message.media),
      mediaKind: message.media?.className
        ? String(message.media.className)
        : null,
      groupedId: message.groupedId != null ? String(message.groupedId) : null,
    };
  }
}
