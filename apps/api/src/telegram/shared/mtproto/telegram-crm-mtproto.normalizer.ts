import { normalizeCrmPeerActivity } from "./telegram-crm-peer-activity";
import type { ResolvedEmoji } from "@telegram-system/shared";
import { BadRequestException } from '@nestjs/common';
import { Api } from 'telegram';
import { returnBigInt } from 'telegram/Helpers';
import { getPeerId, strippedPhotoToJpg } from 'telegram/Utils';
import type {
  TelegramCrmMtprotoCheckpoint,
  TelegramCrmMtprotoMessage,
  TelegramCrmMtprotoPeer,
  TelegramCrmMtprotoUpdate,
} from '@api/telegram/shared/mtproto/telegram-crm-mtproto.types';

import {
  crmMessageEntities,
  crmMessageMetadata,
  type CrmForwardEntities,
  crmMessageReactions,
} from './telegram-crm-message-metadata';

import {
  filterCrmPrivatePeerUpdates,
  isCrmExcludedTelegramUser,
  rememberCrmExcludedTelegramUsers,
} from './telegram-crm-private-peer-policy';

export type TelegramCrmDialogCursor = {
  offsetDate: number;
  offsetId: number;
  offsetUserId?: string;
  offsetChannelId?: string;
  offsetChatId?: string;
  offsetAccessHash?: string;
};

export function telegramLongString(value: unknown) {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'bigint') {
    return value.toString();
  }
  if (typeof value === 'object' && 'toString' in value) {
    const rendered = (value as { toString: () => string }).toString();
    return rendered === '[object Object]' ? '' : rendered;
  }
  return '';
}

function peerUserId(peer: Api.TypePeer | undefined) {
  return peer instanceof Api.PeerUser ? telegramLongString(peer.userId) : null;
}

export function indexCrmForwardEntities(entities: (Api.TypeUser | Api.TypeChat)[]): CrmForwardEntities {
  return new Map(entities.flatMap((entity) =>
    entity instanceof Api.User || entity instanceof Api.Channel || entity instanceof Api.Chat
      ? [[getPeerId(entity), entity] as const] : [],
  ));
}

export function parseTelegramCrmMessage(
  value: Api.TypeMessage,
  entities?: CrmForwardEntities,
  avatars?: ReadonlyMap<string, ResolvedEmoji>,
): TelegramCrmMtprotoMessage | null {
  if (!(value instanceof Api.Message)) return null;
  const telegramUserId = peerUserId(value.peerId);
  if (!telegramUserId) return null;
  return {
    telegramMessageId: value.id,
    telegramUserId,
    direction: value.out ? 'OUTBOUND' : 'INBOUND',
    text: value.message || null,
    sentAt: new Date(value.date * 1_000),
    editedAt: value.editDate ? new Date(value.editDate * 1_000) : null,
    contentMetadata: crmMessageMetadata(value, entities, avatars),
  };
}

export function parseTelegramCrmPeer(
  user: Api.User,
): TelegramCrmMtprotoPeer | null {
  const telegramUserId = telegramLongString(user.id);
  if (
    !telegramUserId ||
    isCrmExcludedTelegramUser(user) ||
    user.accessHash == null
  ) {
    return null;
  }
  const useThumbnail = user.bot || !user.username;
  const stripped = useThumbnail && user.photo instanceof Api.UserProfilePhoto
    ? user.photo.strippedThumb : undefined;
  const thumbnail = stripped && stripped.length >= 4 && stripped.length <= 1024 && stripped[0] === 1
    ? `data:image/jpeg;base64,${strippedPhotoToJpg(stripped).toString('base64')}`
    : null;
  return {
    telegramUserId,
    telegramAccessHash: telegramLongString(user.accessHash),
    username: user.username || null,
    ...(user.bot ? { isBot: true } : {}),
    firstName: user.firstName || null,
    lastName: user.lastName || null,
    phone: user.phone ? `+${user.phone}` : null,
    photoUrl: thumbnail ??
      (user.username ? `https://t.me/i/userpic/320/${user.username}.jpg` : null),
  };
}

export function encodeTelegramCrmDialogCursor(cursor: TelegramCrmDialogCursor) {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

export function decodeTelegramCrmDialogCursor(
  value?: string | null,
): TelegramCrmDialogCursor {
  if (!value) return { offsetDate: 0, offsetId: 0 };
  try {
    const parsed = JSON.parse(
      Buffer.from(value, 'base64url').toString('utf8'),
    ) as Partial<TelegramCrmDialogCursor>;
    if (
      !Number.isInteger(parsed.offsetDate) ||
      !Number.isInteger(parsed.offsetId)
    ) {
      throw new Error('invalid cursor');
    }
    return {
      offsetDate: parsed.offsetDate!,
      offsetId: parsed.offsetId!,
      ...(typeof parsed.offsetUserId === 'string'
        ? { offsetUserId: parsed.offsetUserId }
        : {}),
      ...(typeof parsed.offsetChannelId === 'string' ? { offsetChannelId: parsed.offsetChannelId } : {}),
      ...(typeof parsed.offsetChatId === 'string' ? { offsetChatId: parsed.offsetChatId } : {}),
      ...(typeof parsed.offsetAccessHash === 'string'
        ? { offsetAccessHash: parsed.offsetAccessHash }
        : {}),
    };
  } catch {
    throw new BadRequestException('Invalid Telegram dialog cursor');
  }
}

export function crmDialogOffsetPeer(offset: TelegramCrmDialogCursor): Api.TypeInputPeer | undefined {
  if (offset.offsetChannelId && offset.offsetAccessHash) return new Api.InputPeerChannel({
    channelId: returnBigInt(offset.offsetChannelId), accessHash: returnBigInt(offset.offsetAccessHash),
  });
  if (offset.offsetChatId) return new Api.InputPeerChat({ chatId: returnBigInt(offset.offsetChatId) });
  if (offset.offsetUserId && offset.offsetAccessHash) return new Api.InputPeerUser({
    userId: returnBigInt(offset.offsetUserId), accessHash: returnBigInt(offset.offsetAccessHash),
  });
}

export function crmDialogOffset(peer?: Api.TypeInputPeer) {
  if (peer instanceof Api.InputPeerChannel) return {
    offsetChannelId: telegramLongString(peer.channelId), offsetAccessHash: telegramLongString(peer.accessHash),
  };
  if (peer instanceof Api.InputPeerChat) return { offsetChatId: telegramLongString(peer.chatId) };
  if (peer instanceof Api.InputPeerUser) return {
    offsetUserId: telegramLongString(peer.userId), offsetAccessHash: telegramLongString(peer.accessHash),
  };
  return {};
}

export function telegramCrmCheckpoint(state: {
  pts: number;
  qts?: number;
  date: number;
  seq: number;
}): TelegramCrmMtprotoCheckpoint {
  return {
    pts: state.pts,
    qts: state.qts ?? 0,
    date: state.date,
    seq: state.seq,
  };
}

export function normalizeTelegramCrmUpdate(
  update: Api.TypeUpdate,
  entities?: CrmForwardEntities,
): TelegramCrmMtprotoUpdate | null {
  if (update instanceof Api.UpdateUserTyping || update instanceof Api.UpdateUserStatus) {
    const activity = normalizeCrmPeerActivity(update);
    return activity ? { type: 'peer.activity', telegramUserId: telegramLongString(update.userId), activity } : null;
  }
  if (update instanceof Api.UpdateNotifySettings) {
    if (update.peer instanceof Api.NotifyUsers)
      return { type: 'folders.changed' };
    if (
      update.peer instanceof Api.NotifyPeer &&
      update.peer.peer instanceof Api.PeerUser
    )
      return {
        type: 'folders.changed',
        telegramUserIds: [telegramLongString(update.peer.peer.userId)],
      };
    return null;
  }
  if (update instanceof Api.UpdateFolderPeers) {
    const telegramUserIds = update.folderPeers.flatMap((folder) =>
      folder.peer instanceof Api.PeerUser
        ? [telegramLongString(folder.peer.userId)]
        : [],
    );
    return {
      type: 'folders.changed',
      telegramUserIds,
      sequence: { pts: update.pts, ptsCount: update.ptsCount },
    };
  }
  if (
    update instanceof Api.UpdateDialogFilter ||
    update instanceof Api.UpdateDialogFilters ||
    update instanceof Api.UpdateDialogFilterOrder
  )
    return { type: 'folders.changed' };
  if (update instanceof Api.UpdateNewScheduledMessage) {
    const message = update.message;
    const telegramUserId = message instanceof Api.Message ? peerUserId(message.peerId) : null;
    return telegramUserId
      ? { type: 'schedule.added', telegramUserId, scheduledId: message.id }
      : null;
  }
  if (update instanceof Api.UpdateDeleteScheduledMessages) {
    const telegramUserId = peerUserId(update.peer);
    return telegramUserId ? {
      type: 'schedule.removed',
      telegramUserId,
      scheduledIds: update.messages,
      sentIds: update.messages.filter((_, index) => (update.sentMessages?.[index] ?? 0) > 0),
    } : null;
  }
  if (
    update instanceof Api.UpdateNewMessage ||
    update instanceof Api.UpdateEditMessage
  ) {
    const message = parseTelegramCrmMessage(update.message, entities);
    if (!message) return null;
    return {
      type:
        update instanceof Api.UpdateNewMessage
          ? 'message.new'
          : 'message.edited',
      message,
      sequence: { pts: update.pts, ptsCount: update.ptsCount },
    };
  }
  if (
    update instanceof Api.UpdateReadHistoryInbox ||
    update instanceof Api.UpdateReadHistoryOutbox
  ) {
    const telegramUserId = peerUserId(update.peer);
    if (!telegramUserId) return null;
    return {
      type:
        update instanceof Api.UpdateReadHistoryInbox
          ? 'history.inboxRead'
          : 'history.outboxRead',
      telegramUserId,
      maxTelegramMessageId: update.maxId,
      stillUnreadCount:
        update instanceof Api.UpdateReadHistoryInbox
          ? update.stillUnreadCount
          : null,
      sequence: { pts: update.pts, ptsCount: update.ptsCount },
    };
  }
  if (update instanceof Api.UpdateDeleteMessages) {
    return {
      type: 'message.deleted',
      telegramMessageIds: update.messages,
      sequence: { pts: update.pts, ptsCount: update.ptsCount },
    };
  }
  if (update instanceof Api.UpdateMessageReactions) {
    const telegramUserId = peerUserId(update.peer);
    return telegramUserId
      ? {
          type: 'message.reactions',
          telegramUserId,
          telegramMessageId: update.msgId,
          reactions: crmMessageReactions(update.reactions),
        }
      : null;
  }
  if (update instanceof Api.UpdateUserName) {
    return {
      type: 'peer.metadata',
      telegramUserId: telegramLongString(update.userId),
      username: update.usernames.find((item) => item.active)?.username ?? null,
      firstName: update.firstName || null,
      lastName: update.lastName || null,
    };
  }
  return null;
}

export function normalizeTelegramCrmRaw(
  raw: unknown,
  excluded = new Set<string>(),
) {
  const current =
    raw instanceof Api.Updates || raw instanceof Api.UpdatesCombined
      ? rememberCrmExcludedTelegramUsers(raw.users, excluded)
      : excluded;
  return filterCrmPrivatePeerUpdates(normalizeCrmRawUpdates(raw), current);
}

function normalizeCrmRawUpdates(raw: unknown) {
  if (raw instanceof Api.UpdatesTooLong) {
    return [
      { type: 'sync.gap', reason: 'UPDATES_TOO_LONG' },
    ] satisfies TelegramCrmMtprotoUpdate[];
  }
  if (raw instanceof Api.UpdateShortMessage) {
    return [
      {
        type: 'message.new',
        message: {
          telegramMessageId: raw.id,
          telegramUserId: telegramLongString(raw.userId),
          direction: raw.out ? 'OUTBOUND' : 'INBOUND',
          text: raw.message || null,
          sentAt: new Date(raw.date * 1_000),
          editedAt: null,
          contentMetadata: (() => {
            const metadata = crmMessageMetadata(
              new Api.Message({
                id: raw.id,
                peerId: new Api.PeerUser({ userId: raw.userId }),
                message: raw.message,
                date: raw.date,
                out: raw.out,
                entities: raw.entities,
                replyTo: raw.replyTo,
                fwdFrom: raw.fwdFrom,
                viaBotId: raw.viaBotId,
              }),
            );
            return metadata;
          })(),
        },
        sequence: { pts: raw.pts, ptsCount: raw.ptsCount },
      },
    ] satisfies TelegramCrmMtprotoUpdate[];
  }
  if (raw instanceof Api.UpdateShort) {
    const update = normalizeTelegramCrmUpdate(raw.update);
    return update ? [update] : [];
  }
  if (raw instanceof Api.Updates || raw instanceof Api.UpdatesCombined) {
    const entities = indexCrmForwardEntities([...raw.users, ...raw.chats]);
    return raw.updates
      .map((update) => normalizeTelegramCrmUpdate(update, entities))
      .filter((update): update is TelegramCrmMtprotoUpdate => Boolean(update));
  }
  const update = normalizeTelegramCrmUpdate(raw as Api.TypeUpdate);
  return update ? [update] : [];
}

export function extractTelegramCrmSentMessage(
  result: Api.TypeUpdates,
  telegramUserId: string,
  outgoing?: { text: string; entities?: Api.TypeMessageEntity[]; replyToTelegramMessageId?: number },
) {
  if (result instanceof Api.UpdateShortSentMessage) {
    // A short acknowledgment confirms the sent ID without echoing the body.
    const entities = outgoing ? crmMessageEntities(result.entities ?? outgoing.entities, outgoing.text) : [];
    const reply = outgoing?.replyToTelegramMessageId;
    return {
      telegramMessageId: result.id,
      telegramUserId,
      direction: 'OUTBOUND' as const,
      text: outgoing?.text || null,
      sentAt: new Date(result.date * 1_000),
      editedAt: null,
      contentMetadata: entities.length || reply ? {
        ...(entities.length ? { entities } : {}),
        ...(reply ? { replyToTelegramMessageId: reply } : {}),
      } : null,
    };
  }
  const updates = 'updates' in result ? result.updates : [];
  for (const update of updates) {
    if (update instanceof Api.UpdateNewMessage) {
      const message = parseTelegramCrmMessage(update.message);
      if (message?.telegramUserId === telegramUserId) return message;
    }
  }
  return null;
}
