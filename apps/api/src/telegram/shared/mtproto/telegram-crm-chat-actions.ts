import { parseCrmOutgoingText } from './telegram-crm-chat-text';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { Api, TelegramClient } from 'telegram';
import { returnBigInt } from 'telegram/Helpers';
import { CustomFile } from 'telegram/client/uploads';
import {
  extractTelegramCrmSentMessage,
  parseTelegramCrmMessage,
} from './telegram-crm-mtproto.normalizer';
import { crmMessageMedia } from './telegram-crm-message-metadata';
import {
  CRM_CHAT_MEDIA_LIMIT,
  validateCrmChatUpload,
} from './telegram-crm-chat-media';
import { CrmTransferSlots } from './telegram-crm-transfer-slots';
import type {
  TelegramCrmChatActions,
  TelegramCrmChatPeer,
} from './telegram-crm-mtproto.types';

/** Operates on the existing client. No session, timer, media store or queued transfer. */
export class TelegramCrmChatActionTransport implements TelegramCrmChatActions {
  private static readonly transfers = new CrmTransferSlots(
    'CHAT_TRANSFER_BUSY',
  );
  private static readonly videoTransfers = new CrmTransferSlots(
    'CHAT_VIDEO_BUSY',
  );
  constructor(
    private readonly client: TelegramClient,
    private readonly account: string | TelegramClient = client,
  ) {}

  private peer(input: TelegramCrmChatPeer) {
    if (
      !/^\d+$/.test(input.telegramUserId) ||
      !/^-?\d+$/.test(input.telegramAccessHash)
    )
      throw new BadRequestException('INVALID_PRIVATE_PEER');
    return new Api.InputPeerUser({
      userId: returnBigInt(input.telegramUserId),
      accessHash: returnBigInt(input.telegramAccessHash),
    });
  }

  private async raw(
    input: TelegramCrmChatPeer & { telegramMessageId: number },
  ) {
    if (
      !Number.isSafeInteger(input.telegramMessageId) ||
      input.telegramMessageId < 1
    )
      throw new BadRequestException('INVALID_MESSAGE_ID');
    const rows = await this.client.getMessages(this.peer(input), {
      ids: [input.telegramMessageId],
    });
    const value = rows[0];
    if (!(value instanceof Api.Message) || value.id !== input.telegramMessageId)
      return null;
    const parsed = parseTelegramCrmMessage(value);
    if (!parsed || parsed.telegramUserId !== input.telegramUserId)
      throw new ForbiddenException('MESSAGE_PEER_MISMATCH');
    return value;
  }

  async getReadState(input: TelegramCrmChatPeer) {
    const snapshot = (await this.getReadStates([input])).get(input.telegramUserId);
    if (!snapshot) throw new Error('CHAT_DIALOG_READ_STATE_UNAVAILABLE');
    return snapshot;
  }

  async getReadStates(peers: TelegramCrmChatPeer[]) {
    const result = await this.client.invoke(
      new Api.messages.GetPeerDialogs({
        peers: peers.map((peer) => this.peer(peer)),
      }),
    );
    const requested = new Set(peers.map((peer) => peer.telegramUserId));
    const snapshots = new Map<string, {
      pts: number;
      topMessageId: number;
      unreadCount: number;
      readInboxMaxId: number;
    }>();
    for (const dialog of result.dialogs) {
      if (!(dialog instanceof Api.Dialog) || !(dialog.peer instanceof Api.PeerUser)) continue;
      const userId = dialog.peer.userId.toString();
      if (!requested.has(userId) ||
          ![result.state.pts, dialog.topMessage, dialog.unreadCount, dialog.readInboxMaxId]
            .every((value) => Number.isSafeInteger(value) && value >= 0)) continue;
      snapshots.set(userId, {
        pts: result.state.pts,
        topMessageId: dialog.topMessage,
        unreadCount: dialog.unreadCount,
        readInboxMaxId: dialog.readInboxMaxId,
      });
    }
    return snapshots;
  }

  async getMessage(input: Parameters<TelegramCrmChatActions['getMessage']>[0]) {
    const raw = await this.raw(input);
    return raw ? parseTelegramCrmMessage(raw) : null;
  }

  private async requireRaw(
    input: TelegramCrmChatPeer & { telegramMessageId: number },
  ) {
    const raw = await this.raw(input);
    if (!raw) throw new NotFoundException('TELEGRAM_MESSAGE_UNAVAILABLE');
    return raw;
  }

  async editText(input: Parameters<TelegramCrmChatActions['editText']>[0]) {
    const current = await this.requireRaw(input);
    if (!current.out || current.viaBotId || current.fwdFrom)
      throw new ForbiddenException('MESSAGE_NOT_EDITABLE');
    const [message, entities] = parseCrmOutgoingText(input.text);
    if (!message.trim() || message.length > (current.media ? 1024 : 4096))
      throw new BadRequestException('INVALID_MESSAGE_LENGTH');
    await this.client.invoke(
      new Api.messages.EditMessage({
        peer: this.peer(input),
        id: input.telegramMessageId,
        message,
        entities,
        noWebpage: false,
      }),
    );
    return (
      (await this.getMessage(input)) ??
      Promise.reject(new Error('CHAT_MUTATION_RESULT_UNKNOWN'))
    );
  }

  async deleteMessages(
    input: Parameters<TelegramCrmChatActions['deleteMessages']>[0],
  ) {
    if (
      !input.telegramMessageIds.length ||
      input.telegramMessageIds.length > 50
    )
      throw new BadRequestException('INVALID_DELETE_BATCH');
    for (const telegramMessageId of input.telegramMessageIds)
      await this.requireRaw({ ...input, telegramMessageId });
    await this.client.invoke(
      new Api.messages.DeleteMessages({
        id: input.telegramMessageIds,
        revoke: input.revoke,
      }),
    );
    return { confirmed: true as const };
  }

  async deleteHistory(input: TelegramCrmChatPeer, maxId: number, revoke: boolean) {
    const peer = this.peer(input);
    if (revoke) {
      const entity = await this.client.getEntity(peer).catch((error: unknown) => {
        throw new BadRequestException('CHAT_HISTORY_PEER_UNAVAILABLE', { cause: error });
      });
      if (!(entity instanceof Api.User) || entity.bot || entity.self)
        throw new BadRequestException('CHAT_HISTORY_REVOKE_UNAVAILABLE');
    }
    // A fixed boundary protects messages arriving while Telegram drains chunks.
    let previousPts: number | undefined;
    for (;;) {
      let result: Api.messages.AffectedHistory;
      try {
        result = await this.client.invoke(new Api.messages.DeleteHistory({
          peer, maxId, justClear: false, revoke,
        }));
      } catch (error) {
        if (previousPts === undefined) throw error;
        throw new Error('CHAT_HISTORY_PARTIALLY_DELETED', { cause: error });
      }
      if (result.offset === 0) return;
      if (previousPts !== undefined && result.pts <= previousPts)
        throw new Error('CHAT_HISTORY_DELETION_INCOMPLETE');
      previousPts = result.pts;
    }
  }

  async hasHistoryThrough(input: TelegramCrmChatPeer, maxId: number) {
    const history = await this.client.invoke(new Api.messages.GetHistory({
      peer: this.peer(input), limit: 1, offsetId: 0, offsetDate: 0,
      addOffset: 0, maxId: maxId === 2147483647 ? 0 : maxId + 1, minId: 0,
      hash: returnBigInt(0),
    }));
    if (!('messages' in history))
      throw new Error('CHAT_HISTORY_OUTCOME_UNKNOWN');
    return history.messages.some((message) => !(message instanceof Api.MessageEmpty) && message.id <= maxId);
  }

  async setReaction(
    input: Parameters<TelegramCrmChatActions['setReaction']>[0],
  ) {
    await this.requireRaw(input);
    if (
      input.emoji !== null &&
      (!input.emoji.trim() || input.emoji.length > 64)
    )
      throw new BadRequestException('INVALID_REACTION');
    const reaction =
      input.emoji === null
        ? []
        : /^custom:\d+$/.test(input.emoji)
          ? [
              new Api.ReactionCustomEmoji({
                documentId: returnBigInt(input.emoji.slice(7)),
              }),
            ]
          : [new Api.ReactionEmoji({ emoticon: input.emoji })];
    await this.client.invoke(
      new Api.messages.SendReaction({
        peer: this.peer(input),
        msgId: input.telegramMessageId,
        reaction,
      }),
    );
    return (
      (await this.getMessage(input)) ??
      Promise.reject(new Error('CHAT_MUTATION_RESULT_UNKNOWN'))
    );
  }

  async forwardMessage(
    input: Parameters<TelegramCrmChatActions['forwardMessage']>[0],
  ) {
    const current = await this.requireRaw({
      ...input.origin,
      telegramMessageId: input.telegramMessageId,
    });
    if (current.noforwards) throw new ForbiddenException('PROTECTED_CONTENT');
    const result = await this.client.invoke(
      new Api.messages.ForwardMessages({
        fromPeer: this.peer(input.origin),
        toPeer: this.peer(input.destination),
        id: [input.telegramMessageId],
        randomId: [returnBigInt(input.randomId)],
      }),
    );
    const message = extractTelegramCrmSentMessage(
      result,
      input.destination.telegramUserId,
    );
    if (!message || message.telegramUserId !== input.destination.telegramUserId)
      throw new Error('FORWARD_RESULT_UNKNOWN');
    return message;
  }

  private async transfer<T>(operation: () => Promise<T>) {
    const release = TelegramCrmChatActionTransport.transfers.acquire(
      this.account,
    );
    try {
      return await operation();
    } finally {
      release();
    }
  }

  async sendMedia(input: Parameters<TelegramCrmChatActions['sendMedia']>[0]) {
    const { duration } = validateCrmChatUpload(input);
    const peer = this.peer(input);
    const [message, entities] = parseCrmOutgoingText(input.caption ?? '');
    if (message.length > 1024)
      throw new BadRequestException('INVALID_CAPTION_LENGTH');
    if (input.replyToTelegramMessageId)
      await this.requireRaw({
        ...input,
        telegramMessageId: input.replyToTelegramMessageId,
      });
    return this.transfer(async () => {
      const file = await this.client.uploadFile({
        file: new CustomFile(input.fileName, input.data.length, '', input.data),
        workers: 1,
      });
      const media =
        input.kind === 'IMAGE'
          ? new Api.InputMediaUploadedPhoto({ file })
          : new Api.InputMediaUploadedDocument({
              file,
              mimeType: input.mimeType.split(';', 1)[0].trim().toLowerCase(),
              attributes: [
                new Api.DocumentAttributeFilename({ fileName: input.fileName }),
                ...(input.kind === 'VOICE'
                  ? [
                      new Api.DocumentAttributeAudio({
                        voice: true,
                        duration: duration!,
                      }),
                    ]
                  : []),
              ],
              forceFile: input.kind === 'FILE',
            });
      const result = await this.client.invoke(
        new Api.messages.SendMedia({
          peer,
          media,
          message,
          entities,
          randomId: returnBigInt(input.randomId),
          ...(input.replyToTelegramMessageId
            ? {
                replyTo: new Api.InputReplyToMessage({
                  replyToMsgId: input.replyToTelegramMessageId,
                }),
              }
            : {}),
        }),
      );
      const sent = extractTelegramCrmSentMessage(result, input.telegramUserId);
      if (!sent || sent.telegramUserId !== input.telegramUserId)
        throw new Error('MEDIA_SEND_RESULT_UNKNOWN');
      // ShortSent acknowledgements omit authoritative media metadata. Resolve the
      // actual returned ID before presenting a downloadable attachment.
      if (!sent.contentMetadata?.media) {
        const refreshed = await this.getMessage({
          ...input,
          telegramMessageId: sent.telegramMessageId,
        });
        if (!refreshed?.contentMetadata?.media)
          throw new Error('MEDIA_SEND_RESULT_UNKNOWN');
        return refreshed;
      }
      return sent;
    });
  }

  async streamVideo(
    input: Parameters<NonNullable<TelegramCrmChatActions['streamVideo']>>[0],
    consume: Parameters<NonNullable<TelegramCrmChatActions['streamVideo']>>[1],
  ) {
    const release = TelegramCrmChatActionTransport.videoTransfers.acquire(
      this.account,
    );
    try {
      input.signal.throwIfAborted();
      const current = await this.requireRaw(input);
      const media = crmMessageMedia(current.media);
      if (media?.kind !== 'video' || !current.media || current.noforwards ||
          ('ttlSeconds' in current.media && current.media.ttlSeconds))
        throw new ForbiddenException('MEDIA_UNAVAILABLE');
      if (!Number.isSafeInteger(media.size) || media.size <= 0)
        throw new BadRequestException('CHAT_VIDEO_SIZE_INVALID');

      const client = this.client;
      await consume({
        size: media.size,
        fileName: media.fileName,
        mimeType: /^video\/[a-z0-9][a-z0-9.+-]*$/i.test(media.mimeType)
          ? media.mimeType : 'application/octet-stream',
        async *read(start, end) {
          const requestSize = end - start < 64 * 1024 ? 4096 : 256 * 1024;
          // Aligned reads cannot straddle Telegram's 1 MiB chunk boundary.
          const aligned = start - (start % requestSize);
          let position = aligned;
          for await (const chunk of client.iterDownload(current, {
            offset: aligned,
            requestSize,
            signal: input.signal,
          })) {
            input.signal.throwIfAborted();
            const from = Math.max(0, start - position);
            const until = Math.min(chunk.length, end + 1 - position);
            if (until > from) yield chunk.subarray(from, until);
            position += chunk.length;
            if (position > end) return;
          }
          throw new Error('CHAT_VIDEO_STREAM_INCOMPLETE');
        },
      });
    } finally {
      release();
    }
  }

  async downloadMedia(
    input: Parameters<TelegramCrmChatActions['downloadMedia']>[0],
  ) {
    const current = await this.requireRaw(input);
    const media = crmMessageMedia(current.media);
    const limit = Math.min(CRM_CHAT_MEDIA_LIMIT, input.maxBytes);
    if (!Number.isSafeInteger(limit) || limit < 1)
      throw new BadRequestException('INVALID_DOWNLOAD_LIMIT');
    if (
      !media ||
      !current.media ||
      current.noforwards ||
      ('ttlSeconds' in current.media && current.media.ttlSeconds)
    )
      throw new ForbiddenException('MEDIA_UNAVAILABLE');
    if (
      !Number.isSafeInteger(media.size) ||
      media.size <= 0 ||
      media.size > limit
    )
      throw new PayloadTooLargeException('CHAT_MEDIA_LIMIT_10_MIB');
    return this.transfer(async () => {
      const iterator = this.client.iterDownload(current, { requestSize: 64 * 1024 });
      const chunks: Buffer[] = [];
      let size = 0;
      try {
        for await (const chunk of iterator) {
          size += chunk.length;
          if (size > limit)
            throw new PayloadTooLargeException('CHAT_MEDIA_LIMIT_10_MIB');
          chunks.push(chunk);
        }
      } finally {
        await iterator.return();
      }
      return {
        data: Buffer.concat(chunks, size),
        fileName: media.fileName,
        mimeType: media.mimeType,
      };
    });
  }
}
