import { normalizeTelegramInviteLink } from '@telegram-system/shared/telegram-invite-link';
import { normalizeTelegramChannelId } from '@api/telegram/shared/imports/telegram-post-url';

type Membership = {
  status?: string;
  is_member?: boolean;
  user?: { id?: number | string };
};
export type InviteEventPayload = {
  chat?: { id?: number | string; type?: string };
  date?: number;
  from?: { id?: number | string };
  invite_link?: { invite_link?: string; creator?: { id?: number | string } };
  old_chat_member?: Membership;
  new_chat_member?: Membership;
};
type InviteUpdate = {
  update_id?: number | string;
  chat_join_request?: InviteEventPayload;
  chat_member?: InviteEventPayload;
};

/** No database access: reject foreign or unidentifiable events before journaling. */
export function ownBotInviteEvent(update: InviteUpdate, botId: string) {
  const isRequest = Boolean(update.chat_join_request);
  const event = update.chat_join_request ?? update.chat_member;
  if (
    !event ||
    event.chat?.type !== 'channel' ||
    !event.invite_link ||
    String(event.invite_link.creator?.id ?? '') !== botId
  )
    return null;
  const chatId = normalizeTelegramChannelId(String(event.chat.id ?? ''));
  const url = normalizeTelegramInviteLink(event.invite_link.invite_link ?? '');
  const userId = isRequest ? event.from?.id : event.new_chat_member?.user?.id;
  if (
    !chatId ||
    !url ||
    userId == null ||
    !Number.isInteger(event.date) ||
    update.update_id == null
  )
    return null;
  if (!isRequest) {
    const active = (member?: Membership) =>
      ['member', 'administrator', 'creator'].includes(member?.status ?? '') ||
      (member?.status === 'restricted' && member.is_member === true);
    if (active(event.old_chat_member) || !active(event.new_chat_member))
      return null;
  }
  return {
    updateId: String(update.update_id),
    kind: isRequest ? ('REQUEST' as const) : ('JOIN' as const),
    chatId,
    url,
    telegramUserId: String(userId),
    occurredAt: new Date(event.date! * 1000),
  };
}
