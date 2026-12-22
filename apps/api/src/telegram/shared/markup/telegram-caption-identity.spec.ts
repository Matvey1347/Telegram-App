import { Api } from 'telegram';
import { returnBigInt } from 'telegram/Helpers';
import {
  telegramCaptionIdentity as identity,
  telegramMarkupCaptionIdentity,
} from './telegram-caption-identity';

const text = 'Read more';
const at = { offset: 5, length: 4 };
const link = (url: string) => [new Api.MessageEntityTextUrl({ ...at, url })];

describe('telegramCaptionIdentity', () => {
  it('matches stored markup to the entities Telegram returns for it', () => {
    expect(
      telegramMarkupCaptionIdentity('**Read** [more](https://t.me/a/1)'),
    ).toBe(
      identity(text, [
        new Api.MessageEntityBold({ offset: 0, length: 4 }),
        ...link('https://t.me/a/1'),
      ]),
    );
  });

  it.each([
    ['https://example.test', 'https://example.test/'],
    ['https://EXAMPLE.test/a', 'https://example.test/a'],
    ['https://telegram.me/a/1', 'https://t.me/a/1'],
    ['https://t.me/joinchat/AbC', 'https://t.me/+AbC'],
  ])('treats %s and %s as one destination', (left, right) => {
    expect(identity(text, link(left))).toBe(identity(text, link(right)));
  });

  it('separates destinations, styles, emoji and mentions', () => {
    const emoji = (id: number) => [
      new Api.MessageEntityCustomEmoji({ ...at, documentId: returnBigInt(id) }),
    ];
    const user = (id: number) => [
      new Api.MessageEntityMentionName({ ...at, userId: returnBigInt(id) }),
    ];
    const variants = [
      [],
      link('https://t.me/a/1'),
      link('https://t.me/a/2'),
      link('https://t.me/a/1?x=1'),
      link('https://t.me/+AbC'),
      link('https://t.me/+abc'),
      [new Api.MessageEntityBold(at)],
      [new Api.MessageEntityBold({ offset: 0, length: 4 })],
      emoji(1),
      emoji(2),
      user(1),
      user(2),
    ].map((entities) => identity(text, entities));
    expect(new Set([...variants, identity('Read less', [])]).size).toBe(
      variants.length + 1,
    );
  });

  it('ignores entities Telegram derives from the text and edge whitespace', () => {
    expect(
      identity('#tag now', [
        new Api.MessageEntityHashtag({ offset: 0, length: 4 }),
      ]),
    ).toBe(identity('#tag now', []));
    expect(
      identity(text, [new Api.MessageEntityBold({ offset: 0, length: 5 })]),
    ).toBe(
      identity(text, [new Api.MessageEntityBold({ offset: 0, length: 4 })]),
    );
  });

  it('never identifies a caption with an entity it does not know', () => {
    expect(identity(text, [new Api.MessageEntityUnknown(at)])).toBeNull();
  });
});
