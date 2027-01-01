import { findRegionalChannel } from './regional-channel-match';

describe('matching a regional channel already owned by a client', () => {
  it('uses the Telegram identity even when the channel has been renamed', () => {
    expect(
      findRegionalChannel(
        [{ id: 'existing', title: 'Старое название', telegramChatId: '44' }],
        { title: 'Новое название', telegramChatId: '44' },
      ),
    ).toBe('existing');
  });

  it('reuses a unique title when the existing channel has no known identity', () => {
    expect(
      findRegionalChannel(
        [{ id: 'existing', title: 'Репортёр Київ', telegramChatId: null }],
        { title: 'репортёр  Київ', telegramChatId: '44' },
      ),
    ).toBe('existing');
  });

  it('does not equate different known Telegram channels with the same title', () => {
    expect(
      findRegionalChannel(
        [{ id: 'other', title: 'Репортёр Київ', telegramChatId: '45' }],
        { title: 'Репортёр Київ', telegramChatId: '44' },
      ),
    ).toBeNull();
  });

  it('refuses an ambiguous name rather than silently choosing a channel', () => {
    expect(() =>
      findRegionalChannel(
        [
          { id: 'one', title: 'Репортёр Київ', telegramChatId: null },
          { id: 'two', title: 'Репортёр Київ', telegramChatId: null },
        ],
        { title: 'Репортёр Київ', telegramChatId: null },
      ),
    ).toThrow();
  });

  it('refuses ambiguous identities written in different Telegram ID formats', () => {
    expect(() =>
      findRegionalChannel(
        [
          { id: 'one', title: 'Київ', telegramChatId: '44' },
          { id: 'two', title: 'Київ', telegramChatId: '-10044' },
        ],
        { title: 'Київ', telegramChatId: '44' },
      ),
    ).toThrow();
  });
});
