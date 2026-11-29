import { Api } from 'telegram';
import { returnBigInt } from 'telegram/Helpers';
import { normalizeTelegramCrmUpdate } from './telegram-crm-mtproto.normalizer';

describe('Telegram CRM private peer updates', () => {
  const userId = returnBigInt(42);

  it('keeps Telegram privacy approximations instead of inventing a timestamp', () => {
    expect(normalizeTelegramCrmUpdate(new Api.UpdateUserStatus({
      userId, status: new Api.UserStatusRecently({}),
    }))).toEqual({ type: 'peer.activity', telegramUserId: '42', activity: { kind: 'presence', state: 'RECENTLY', at: null } });
  });

  it('clears typing on cancellation', () => {
    expect(normalizeTelegramCrmUpdate(new Api.UpdateUserTyping({
      userId, action: new Api.SendMessageCancelAction(),
    }))).toEqual({ type: 'peer.activity', telegramUserId: '42', activity: { kind: 'typing', activeUntil: null } });
  });

  it.each([[undefined, []], [[500], [12]]])('distinguishes removed queue entries from sent messages', (sentMessages, sentIds) => {
    expect(normalizeTelegramCrmUpdate(new Api.UpdateDeleteScheduledMessages({
      peer: new Api.PeerUser({ userId }), messages: [12], sentMessages,
    }))).toEqual({ type: 'schedule.removed', telegramUserId: '42', scheduledIds: [12], sentIds });
  });
});
