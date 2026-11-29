import { Api } from 'telegram';
import type { CrmChatActivity } from '@telegram-system/shared';

export function normalizeCrmPeerActivity(update: Api.UpdateUserTyping | Api.UpdateUserStatus): CrmChatActivity | null {
  if (update instanceof Api.UpdateUserTyping) {
    if (update.action instanceof Api.SendMessageCancelAction) return { kind: 'typing', activeUntil: null };
    if (update.action instanceof Api.SendMessageTypingAction) {
      return { kind: 'typing', activeUntil: new Date(Date.now() + 5_000).toISOString() };
    }
    return null;
  }
  return normalizeCrmPresence(update.status);
}

export function normalizeCrmPresence(status: Api.TypeUserStatus): Extract<CrmChatActivity, { kind: "presence" }> {
  if (status instanceof Api.UserStatusOnline) return { kind: 'presence', state: 'ONLINE', at: new Date(status.expires * 1_000).toISOString() };
  if (status instanceof Api.UserStatusOffline) return { kind: 'presence', state: 'OFFLINE', at: new Date(status.wasOnline * 1_000).toISOString() };
  if (status instanceof Api.UserStatusRecently) return { kind: 'presence', state: 'RECENTLY', at: null };
  if (status instanceof Api.UserStatusLastWeek) return { kind: 'presence', state: 'LAST_WEEK', at: null };
  if (status instanceof Api.UserStatusLastMonth) return { kind: 'presence', state: 'LAST_MONTH', at: null };
  return { kind: 'presence', state: 'UNKNOWN', at: null };
}
