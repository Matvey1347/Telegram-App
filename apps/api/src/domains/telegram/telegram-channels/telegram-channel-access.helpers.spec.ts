import {
  appendFollowupTextMessageForImagesThenText,
  channelRef,
  fallbackAccessMode,
  sourceDisplayName,
} from './telegram-channel-access.helpers';

describe('telegram-channel-access helpers', () => {
  it('channelRef prefers chat id, then @username', () => {
    expect(channelRef({ username: 'a', telegramChatId: '-100' })).toBe('-100');
    expect(channelRef({ username: 'a', telegramChatId: null })).toBe('@a');
    expect(channelRef({ username: '@a', telegramChatId: null })).toBe('@a');
    expect(channelRef({ username: null, telegramChatId: null })).toBeNull();
  });

  it('fallbackAccessMode picks mode by username, join request, invite', () => {
    expect(fallbackAccessMode({ username: 'a' })).toBe('PUBLIC');
    expect(fallbackAccessMode({ requiresJoinRequest: true })).toBe('PRIVATE_JOIN_REQUEST');
    expect(fallbackAccessMode({ inviteLink: 'x' })).toBe('PRIVATE_INVITE');
    expect(fallbackAccessMode({})).toBe('UNKNOWN');
  });

  it('sourceDisplayName falls back username > firstName > label > phone', () => {
    const base = { label: '', username: null, firstName: null, phoneMasked: null };
    expect(sourceDisplayName({ ...base, username: 'u' })).toBe('@u');
    expect(sourceDisplayName({ ...base, firstName: 'F' })).toBe('F');
    expect(sourceDisplayName(base)).toBe('MTProto account');
  });

  it('appends the text follow-up only for IMAGES_THEN_TEXT with a single media message', () => {
    const media = { id: '1', date: 5, hasMedia: true } as never;
    const text = { id: '2', date: 5, hasMedia: false } as never;
    expect(appendFollowupTextMessageForImagesThenText('IMAGES_THEN_TEXT', [media], [text])).toEqual([media, text]);
    expect(appendFollowupTextMessageForImagesThenText('TEXT', [media], [text])).toEqual([media]);
  });
});
