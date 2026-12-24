import type { ManagedPostSyncMessage } from './telegram-channels.internal';

/** Pure helpers of TelegramChannelAccessService (R76 slice 5). */
export function channelRef(channel: {
  username: string | null;
  telegramChatId: string | null;
}) {
  if (channel.telegramChatId) return channel.telegramChatId;
  if (channel.username) {
    return channel.username.startsWith('@')
      ? channel.username
      : `@${channel.username}`;
  }
  return null;
}

export function mtprotoChannelReference(channel: {
  username: string | null;
  telegramChatId: string | null;
  inviteLink?: string | null;
  telegramAccessHash?: string | null;
}) {
  return {
    username: channel.username,
    telegramChatId: channel.telegramChatId,
    inviteLink: channel.inviteLink || null,
    telegramAccessHash: channel.telegramAccessHash || null,
  };
}

export function fallbackAccessMode(channel: {
  username?: string | null;
  inviteLink?: string | null;
  requiresJoinRequest?: boolean | null;
}):
  | 'PUBLIC'
  | 'PRIVATE'
  | 'PRIVATE_INVITE'
  | 'PRIVATE_JOIN_REQUEST'
  | 'UNKNOWN' {
  if (channel.username) return 'PUBLIC';
  if (channel.requiresJoinRequest) return 'PRIVATE_JOIN_REQUEST';
  if (channel.inviteLink) return 'PRIVATE_INVITE';
  return 'UNKNOWN';
}

export function appendFollowupTextMessageForImagesThenText(
  publishMode: string | null,
  messages: ManagedPostSyncMessage[],
  recentPublished: ManagedPostSyncMessage[],
) {
  if (
    publishMode !== 'IMAGES_THEN_TEXT' ||
    messages.length !== 1 ||
    !messages[0]?.hasMedia
  ) {
    return messages;
  }
  const mediaMessage = messages[0];
  const followup = recentPublished
    .filter(
      (candidate) =>
        !candidate.hasMedia &&
        candidate.date === mediaMessage.date &&
        Number(candidate.id) > Number(mediaMessage.id),
    )
    .sort((left, right) => Number(left.id) - Number(right.id))[0];
  return followup ? [mediaMessage, followup] : messages;
}

export function sourceDisplayName(account: {
  label: string;
  username: string | null;
  firstName: string | null;
  phoneMasked?: string | null;
}) {
  return account.username
    ? `@${account.username}`
    : account.firstName ||
        account.label ||
        account.phoneMasked ||
        'MTProto account';
}

