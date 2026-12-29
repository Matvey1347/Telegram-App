import {
  classifyTelegramSendFailure,
  watchTelegramSendAttempts,
} from './telegram-mtproto-send-rejection';
import type { CrmChatPresenceSnapshot } from '@telegram-system/shared';
import { TelegramCrmForwardAvatars } from './telegram-crm-forward-avatars';
import { TelegramCrmProfilePhotos } from './telegram-crm-profile-photos';
import { CrmReactionAssets } from './telegram-crm-reaction-assets';
import { readCrmPeerDialogs } from './telegram-crm-peer-dialogs';
import { parseCrmOutgoingText } from './telegram-crm-chat-text';
import {
  filterCrmPrivatePeerUpdates,
  rememberCrmExcludedTelegramUsers,
} from './telegram-crm-private-peer-policy';
import { TelegramCrmChatActionTransport } from './telegram-crm-chat-actions';
import { TelegramCrmDialogFolders } from './telegram-crm-dialog-folders';
import { TelegramLeadChannelReader } from './telegram-lead-channel-reader';
import { BadRequestException, Injectable } from '@nestjs/common';
import { Api, TelegramClient } from 'telegram';
import { normalizeCrmPresence } from './telegram-crm-peer-activity';
import { withLocalCrmManualSend } from './telegram-mtproto-local-readonly';
import { returnBigInt } from 'telegram/Helpers';
import {
  closeTelegramMtprotoSession,
  createTelegramMtprotoSession,
  subscribeTelegramMtprotoSessionInvalidation,
} from '@api/telegram/shared/mtproto/telegram-mtproto-session.factory';
import type {
  TelegramCrmMtprotoCheckpoint,
  TelegramCrmMtprotoCredentials,
  TelegramCrmMtprotoDialog,
  TelegramCrmMtprotoDifference,
  TelegramCrmMtprotoHandle,
  TelegramCrmMtprotoMessage,
  TelegramCrmMtprotoPeer,
  TelegramCrmMtprotoUpdate,
} from '@api/telegram/shared/mtproto/telegram-crm-mtproto.types';
import {
  crmDialogOffset,
  crmDialogOffsetPeer,
  decodeTelegramCrmDialogCursor,
  encodeTelegramCrmDialogCursor,
  extractTelegramCrmSentMessage,
  indexCrmForwardEntities,
  normalizeTelegramCrmRaw,
  normalizeTelegramCrmUpdate,
  parseTelegramCrmMessage,
  parseTelegramCrmPeer,
  telegramCrmCheckpoint,
  telegramLongString,
} from '@api/telegram/shared/mtproto/telegram-crm-mtproto.normalizer';

class GramJsTelegramCrmHandle implements TelegramCrmMtprotoHandle {
  private closePromise?: Promise<void>;
  private readonly excludedUsers = new Set<string>();
  private readonly forwardAvatars: TelegramCrmForwardAvatars;
  private readonly reactionAssets: CrmReactionAssets;
  private readonly profilePhotos: TelegramCrmProfilePhotos;
  private readonly dialogFolders: TelegramCrmDialogFolders;
  readonly leadDiscovery: TelegramLeadChannelReader;
  readonly chatActions: TelegramCrmChatActionTransport;

  constructor(
    private readonly client: TelegramClient,
    accountId?: string,
  ) {
    this.chatActions = new TelegramCrmChatActionTransport(client, accountId);
    this.forwardAvatars = new TelegramCrmForwardAvatars(client);
    this.profilePhotos = new TelegramCrmProfilePhotos(client);
    this.reactionAssets = new CrmReactionAssets(client);
    this.dialogFolders = new TelegramCrmDialogFolders(client);
    this.leadDiscovery = new TelegramLeadChannelReader(client);
  }

  getReactionAssets(ids: string[], signal?: AbortSignal) {
    return this.reactionAssets.get(ids, signal);
  }

  listPrivatePeerDialogs(peers: Parameters<typeof readCrmPeerDialogs>[2]) {
    return readCrmPeerDialogs(this.client, this.dialogFolders, peers);
  }

  async listPrivateDialogs({
    cursor,
    limit = 100,
  }: {
    cursor?: string | null;
    limit?: number;
  }) {
    const pageSize = Math.min(100, Math.max(1, limit));
    const offset = decodeTelegramCrmDialogCursor(cursor);
    const rows = await this.client.getDialogs({
      limit: pageSize,
      // GramJS treats even zero as an active date filter and then discards
      // every normal dialog whose message date is greater than zero.
      offsetDate: cursor ? offset.offsetDate : undefined,
      offsetId: offset.offsetId,
      offsetPeer: crmDialogOffsetPeer(offset),
    });
    const loadedFolderFilters =
      await this.dialogFolders.getDialogFolderFilters(!cursor);
    const privateDialogs = rows.flatMap((dialog) => {
      const entity = dialog.entity;
      const peer = entity instanceof Api.User ? parseTelegramCrmPeer(entity) : null;
      return entity instanceof Api.User && peer ? [{ dialog, entity, peer }] : [];
    });
    const photos = await this.profilePhotos.readPage(privateDialogs.map(({ entity }) => entity));
    const dialogs: TelegramCrmMtprotoDialog[] = [];
    for (const { dialog, entity, peer } of privateDialogs) {
      peer.photoUrl = photos.get(entity) ?? peer.photoUrl;
      const lastMessage = dialog.message
        ? parseTelegramCrmMessage(dialog.message)
        : null;
      dialogs.push({
        peer,
        telegramDialogId: telegramLongString(dialog.id),
        muteUntil: dialog.dialog instanceof Api.Dialog ? dialog.dialog.notifySettings.muteUntil ?? null : undefined,
        unreadCount: Math.max(0, dialog.unreadCount || 0),
        lastMessage,
        folderMembershipIds: loadedFolderFilters
          .filter((filter) =>
            this.dialogFolders.matchesFolder(filter, dialog, entity, true),
          )
          .map((filter) => filter.folder.id),
        folderIds: loadedFolderFilters
          .filter((filter) =>
            this.dialogFolders.matchesFolder(filter, dialog, entity),
          )
          .map((filter) => filter.folder.id),
      });
    }
    const last = rows.at(-1);
    const lastMessage = last?.message;
    const exhausted = rows.length < pageSize;
    return {
      dialogs,
      folders: loadedFolderFilters.map((filter) => filter.folder),
      scanned: rows.length,
      total: rows.total ?? rows.length,
      exhausted,
      nextCursor:
        exhausted || !lastMessage
          ? null
          : encodeTelegramCrmDialogCursor({
              offsetDate: lastMessage.date,
              offsetId: lastMessage.id,
              ...crmDialogOffset(last?.inputEntity),
            }),
    };
  }

  setDialogFolderMembership(
    input: Parameters<TelegramCrmDialogFolders['setDialogFolderMembership']>[0],
  ) {
    return this.dialogFolders.setDialogFolderMembership(input);
  }

  async getScheduledMessageIds(input: {
    telegramUserId: string;
    telegramAccessHash: string;
  }) {
    const history = await this.client.invoke(
      new Api.messages.GetScheduledHistory({
        peer: this.inputPeer(input.telegramUserId, input.telegramAccessHash),
        hash: returnBigInt(0),
      }),
    );
    if (!('messages' in history))
      throw new Error('Telegram scheduled history was not returned');
    return history.messages.flatMap((message) =>
      message instanceof Api.Message ? [message.id] : [],
    );
  }

  async getHistory(input: {
    telegramUserId: string;
    telegramAccessHash: string;
    beforeTelegramMessageId?: number | null;
    includeForwardAvatars?: boolean;
    includePeerPhoto?: boolean;
    limit?: number;
  }) {
    const limit = Math.min(100, Math.max(1, input.limit ?? 50));
    const peer = this.inputPeer(input.telegramUserId, input.telegramAccessHash);
    const response = await this.client.invoke(new Api.messages.GetHistory({
      peer,
      limit,
      offsetId: input.beforeTelegramMessageId ?? 0,
      offsetDate: 0,
      addOffset: 0,
      maxId: 0,
      minId: 0,
      hash: returnBigInt(0),
    }));
    if (!('messages' in response)) throw new BadRequestException('CRM_HISTORY_UNAVAILABLE');
    const { messages: rows } = response;
    const sources = indexCrmForwardEntities([...response.users, ...response.chats]);
    const user = sources.get(input.telegramUserId);
    const [avatars, peerPhotoUrl] = await Promise.all([
      input.includeForwardAvatars ? this.forwardAvatars.readPage(rows, sources, peer) : undefined,
      input.includePeerPhoto && user instanceof Api.User ? this.profilePhotos.read(user, peer) : undefined,
    ]);
    const messages = rows
      .map((row) => parseTelegramCrmMessage(row, sources, avatars))
      .filter((row): row is TelegramCrmMtprotoMessage => Boolean(row));
    const exhausted = rows.length < limit;
    const cursor = Math.min(
      ...rows
        .map((row) => row.id)
        .filter((id) => Number.isSafeInteger(id) && id > 0),
    );
    if (
      !exhausted &&
      (!Number.isFinite(cursor) ||
        (input.beforeTelegramMessageId &&
          cursor >= input.beforeTelegramMessageId))
    )
      throw new BadRequestException('CRM_HISTORY_CURSOR_UNAVAILABLE');
    return {
      messages,
      exhausted,
      nextBeforeTelegramMessageId: exhausted ? null : cursor,
      ...(peerPhotoUrl ? { peerPhotoUrl } : {}),
      ...(user instanceof Api.User && user.status
        ? { presence: normalizeCrmPresence(user.status) }
        : {}),
    };
  }

  async resolvePrivatePeer(input: {
    telegramUserId: string;
    username?: string | null;
  }) {
    let entity: Api.User | Api.Channel | Api.Chat;
    try {
      entity = (await this.client.getEntity(input.telegramUserId)) as
        | Api.User
        | Api.Channel
        | Api.Chat;
    } catch (error) {
      if (!input.username) throw error;
      entity = (await this.client.getEntity(input.username)) as
        | Api.User
        | Api.Channel
        | Api.Chat;
    }
    if (!(entity instanceof Api.User)) {
      throw new BadRequestException('Telegram peer is not a private user');
    }
    const peer = parseTelegramCrmPeer(entity);
    if (!peer) throw new BadRequestException('Telegram peer is not eligible');
    if (peer.telegramUserId !== input.telegramUserId) {
      throw new BadRequestException('Resolved Telegram peer ID does not match');
    }
    return peer;
  }

  async resolvePrivatePeerReference(
    reference: string,
    options?: { requirePhoto?: boolean },
  ) {
    const normalized = reference.trim();
    if (!normalized) throw new BadRequestException('Telegram user is required');
    const entity = (await this.client.getEntity(normalized)) as
      | Api.User
      | Api.Channel
      | Api.Chat;
    if (!(entity instanceof Api.User)) {
      throw new BadRequestException('Telegram peer is not a private user');
    }
    const peer = parseTelegramCrmPeer(entity);
    if (!peer) throw new BadRequestException('Telegram peer is not eligible');
    return {
      ...peer,
      // A public userpic URL exists only for usernames. Download the actual
      // profile photo so contacts resolved by phone receive their avatar too.
      photoUrl:
        (await (options?.requirePhoto
          ? this.profilePhotos.require(entity)
          : this.profilePhotos.read(entity))) ?? peer.photoUrl,
    };
  }

  async sendText(input: {
    localManual?: boolean;
    telegramUserId: string;
    telegramAccessHash: string;
    text: string;
    randomId: bigint;
    replyToTelegramMessageId?: number;
  }) {
    const [message, entities] = parseCrmOutgoingText(input.text);
    if (!message.trim() || message.length > 4096)
      throw new BadRequestException('INVALID_MESSAGE_LENGTH');
    if (
      input.replyToTelegramMessageId &&
      !(await this.chatActions.getMessage({
        ...input,
        telegramMessageId: input.replyToTelegramMessageId,
      }))
    )
      throw new BadRequestException('REPLY_MESSAGE_UNAVAILABLE');
    const request = new Api.messages.SendMessage({
      peer: this.inputPeer(input.telegramUserId, input.telegramAccessHash),
      message,
      entities,
      ...(input.replyToTelegramMessageId
        ? {
            replyTo: new Api.InputReplyToMessage({
              replyToMsgId: input.replyToTelegramMessageId,
            }),
          }
        : {}),
      randomId: returnBigInt(input.randomId),
      noWebpage: false,
      silent: false,
    });
    // Marks a refusal that provably sent nothing: the message may be tried again.
    const observe = watchTelegramSendAttempts(this.client);
    const result = await (
      input.localManual
        ? withLocalCrmManualSend(this.client, request, () =>
            this.client.invoke(request),
          )
        : this.client.invoke(request)
    ).catch((error: unknown) => {
      observe(error);
      throw classifyTelegramSendFailure(error, {
        started: true,
        accepted: false,
      });
    });
    const sentMessage = extractTelegramCrmSentMessage(
      result,
      input.telegramUserId,
      { text: message, entities, replyToTelegramMessageId: input.replyToTelegramMessageId },
    );
    if (!sentMessage)
      throw new Error('Telegram did not return the sent message');
    return sentMessage;
  }

  async peerPresence(input: { telegramUserId: string; telegramAccessHash: string }): Promise<CrmChatPresenceSnapshot> {
    const users = await this.client.invoke(new Api.users.GetUsers({
      id: [new Api.InputUser({
        userId: returnBigInt(input.telegramUserId),
        accessHash: returnBigInt(input.telegramAccessHash),
      })],
    }));
    const user = users[0];
    if (!(user instanceof Api.User))
      return { presence: null, peerKind: null };
    const peerKind = user.bot ? 'BOT' : user.self ? 'SELF' : 'PERSON';
    return {
      peerKind,
      presence: peerKind !== 'BOT' && user.status ? normalizeCrmPresence(user.status) : null,
    };
  }

  async notificationSettings(input: {
    telegramUserId: string;
    telegramAccessHash: string;
    muteSeconds?: number;
  }) {
    const now = Math.floor(Date.now() / 1000);
    const peer = this.inputPeer(input.telegramUserId, input.telegramAccessHash);
    if (input.muteSeconds !== undefined) {
      const muteUntil =
        input.muteSeconds === 0
          ? 0
          : Math.min(2_147_483_647, now + input.muteSeconds);
      const accepted = await this.client.invoke(
        new Api.account.UpdateNotifySettings({
          peer,
          settings: new Api.InputPeerNotifySettings({ muteUntil }),
        }),
      );
      if (!accepted)
        throw new Error('Telegram rejected the notification setting');
    }
    const settings = await this.client.invoke(
      new Api.account.GetNotifySettings({ peer }),
    );
    const muteUntil = settings.muteUntil ?? 0;
    return { muteUntil: muteUntil > now ? muteUntil : null };
  }

  async markRead(input: {
    telegramUserId: string;
    telegramAccessHash: string;
    maxTelegramMessageId: number;
  }) {
    await this.client.invoke(
      new Api.messages.ReadHistory({
        peer: this.inputPeer(input.telegramUserId, input.telegramAccessHash),
        maxId: input.maxTelegramMessageId,
      }),
    );
  }

  async getState() {
    return telegramCrmCheckpoint(
      await this.client.invoke(new Api.updates.GetState()),
    );
  }

  async getDifference(
    from: TelegramCrmMtprotoCheckpoint,
  ): Promise<TelegramCrmMtprotoDifference> {
    const result = await this.client.invoke(
      new Api.updates.GetDifference({
        pts: from.pts,
        ptsLimit: 500,
        ptsTotalLimit: 500,
        qts: from.qts,
        qtsLimit: 500,
        date: from.date,
      }),
    );
    if (result instanceof Api.updates.DifferenceTooLong) {
      return {
        updates: [],
        peers: [],
        checkpoint: { ...from, pts: result.pts },
        final: false,
        tooLong: true,
      };
    }
    if (result instanceof Api.updates.DifferenceEmpty) {
      return {
        updates: [],
        peers: [],
        checkpoint: { ...from, date: result.date, seq: result.seq },
        final: true,
        tooLong: false,
      };
    }
    const state =
      result instanceof Api.updates.DifferenceSlice
        ? result.intermediateState
        : result.state;
    const newMessages = result.newMessages
      .map((message) => parseTelegramCrmMessage(message))
      .filter((message): message is TelegramCrmMtprotoMessage =>
        Boolean(message),
      )
      .map((message) => ({ type: 'message.new', message }) as const);
    const otherUpdates = result.otherUpdates
      .map((update) => normalizeTelegramCrmUpdate(update))
      .filter((update): update is TelegramCrmMtprotoUpdate => Boolean(update));
    const excluded = rememberCrmExcludedTelegramUsers(
      result.users,
      this.excludedUsers,
    );
    const updates = filterCrmPrivatePeerUpdates(
      [...newMessages, ...otherUpdates],
      excluded,
    );
    const privateUserIds = new Set(
      updates.flatMap((update) => {
        if (update.type === 'message.new' || update.type === 'message.edited') {
          return [update.message.telegramUserId];
        }
        if (
          update.type === 'history.inboxRead' ||
          update.type === 'history.outboxRead'
        ) {
          return [update.telegramUserId];
        }
        return [];
      }),
    );
    return {
      updates,
      peers: result.users
        .filter((user): user is Api.User => user instanceof Api.User)
        .map((user) => parseTelegramCrmPeer(user))
        .filter((peer): peer is TelegramCrmMtprotoPeer =>
          Boolean(peer && privateUserIds.has(peer.telegramUserId)),
        ),
      checkpoint: telegramCrmCheckpoint(state),
      final: !(result instanceof Api.updates.DifferenceSlice),
      tooLong: false,
    };
  }

  onUpdate(
    handler: (update: TelegramCrmMtprotoUpdate) => void,
    onError?: (error: Error) => void,
    canYield?: () => boolean,
  ) {
    const rawHandler = (raw: unknown) => {
      for (const update of normalizeTelegramCrmRaw(raw, this.excludedUsers))
        handler(update);
    };
    if (onError) {
      this.client.onError = (error) => {
        onError(error);
        return Promise.resolve();
      };
    }
    this.client.addEventHandler(rawHandler);
    const unsubscribe = onError
      ? subscribeTelegramMtprotoSessionInvalidation(this.client, onError, canYield)
      : () => undefined;
    return () => {
      unsubscribe();
      this.client.removeEventHandler(rawHandler, undefined as never);
      if (onError) this.client.onError = () => Promise.resolve();
    };
  }

  close() {
    return (this.closePromise ??= closeTelegramMtprotoSession(this.client));
  }

  private inputPeer(telegramUserId: string, accessHash: string) {
    if (!/^\d+$/.test(telegramUserId) || !/^-?\d+$/.test(accessHash)) {
      throw new BadRequestException('Invalid Telegram private peer');
    }
    return new Api.InputPeerUser({
      userId: returnBigInt(telegramUserId),
      accessHash: returnBigInt(accessHash),
    });
  }
}

@Injectable()
export class TelegramCrmMtprotoAdapter {
  async open(
    credentials: TelegramCrmMtprotoCredentials,
    signal?: AbortSignal,
  ): Promise<TelegramCrmMtprotoHandle> {
    const client = await createTelegramMtprotoSession(
      { ...credentials, localStandUse: 'crm-read' },
      signal,
      false,
      undefined,
      true,
    );
    return new GramJsTelegramCrmHandle(client, credentials.accountId);
  }
}

export const telegramCrmMtprotoParsers = {
  parseMessage: parseTelegramCrmMessage,
  parsePeer: parseTelegramCrmPeer,
  normalizedUpdate: normalizeTelegramCrmUpdate,
};
