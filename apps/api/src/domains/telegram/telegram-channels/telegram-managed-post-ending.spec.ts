import {
  applyChannelEnding,
  channelPostEnding,
  closingTelegramLinks,
} from './telegram-managed-post-ending';

const link = 'https://t.me/+NewLink1';
const old = 'https://t.me/+OldLink1';
const ending = `![📣](tg://emoji?id=57)  [Канал](${link})`;
const apply = (text: string) => applyChannelEnding(text, ending, [link, old]);

describe('channel ending of a managed post', () => {
  it('is added to a post without it', () => {
    expect(apply('Текст посту\n')).toBe(`Текст посту\n\n${ending}`);
    expect(apply('')).toBe(ending);
  });

  it('replaces a bare channel link instead of adding a second one', () => {
    expect(apply(`Текст\n\n${old}`)).toBe(`Текст\n\n${ending}`);
    expect(apply(`Текст\n\n${link}`)).toBe(`Текст\n\n${ending}`);
  });

  it('replaces a signature with an outdated link and keeps its hashtag', () => {
    expect(
      apply(`Текст\n\n![📢](tg://emoji?id=57)  [Канал](${old}) | #тег`),
    ).toBe(`Текст\n\n${ending} | #тег`);
    expect(apply(`Текст\n\n📣 [Канал](${old})\n\n#тег`)).toBe(
      `Текст\n\n${ending}\n\n#тег`,
    );
  });

  it.each([
    `Текст\n\n${ending}`,
    `Текст\n\n${ending} | #тег`,
    `Текст\n\n${ending}\n\n#тег`,
    `Текст\n\n![📢](tg://emoji?id=57)  [Канал](${link})`,
  ])('leaves a post that already has it untouched', (text) => {
    expect(apply(text)).toBe(text);
  });

  it('never replaces a link to something else', () => {
    const text = 'Текст\n\n[Інший канал](https://t.me/+Foreign)';
    expect(apply(text)).toBe(`${text}\n\n${ending}`);
    const inline = `Читайте [наш канал](${old}) щодня`;
    expect(apply(inline)).toBe(`${inline}\n\n${ending}`);
  });

  it('changes nothing for a channel without an ending', () => {
    expect(applyChannelEnding('Текст', '', [])).toBe('Текст');
  });

  it('reads links only from the closing lines', () => {
    expect(closingTelegramLinks(`${old}\n1\n2\n3`)).toEqual([]);
    expect(closingTelegramLinks(`1\n[a](${old}) | #t`)).toEqual([old]);
  });

  it('prefers the configured ending over the channel signature', () => {
    const channel = {
      title: 'Канал',
      username: null,
      description: null,
      inviteLink: null,
      defaultInviteLink: { url: old, isRevoked: true },
      publicInviteLink: { url: link, isRevoked: false },
      presentationIcon: null,
    };
    expect(channelPostEnding('Своя', channel)).toBe('Своя');
    expect(channelPostEnding('', channel)).toBe(`📣  [Канал](${link})`);
  });
});
