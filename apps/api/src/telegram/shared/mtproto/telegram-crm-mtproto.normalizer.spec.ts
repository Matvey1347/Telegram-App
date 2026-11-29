import { BadRequestException } from '@nestjs/common';
import { Api } from 'telegram';
import { BinaryReader } from 'telegram/extensions/BinaryReader';
import { returnBigInt } from 'telegram/Helpers';
import {
  decodeTelegramCrmDialogCursor,
  encodeTelegramCrmDialogCursor,
  extractTelegramCrmSentMessage,
  normalizeTelegramCrmRaw,
  parseTelegramCrmPeer,
} from '@api/telegram/shared/mtproto/telegram-crm-mtproto.normalizer';

describe('Telegram CRM MTProto normalizer', () => {
  it('keeps the text and formatting of a compact send acknowledgment', () => {
    const result = new Api.UpdateShortSentMessage({
      id: 30, pts: 40, ptsCount: 1, date: 1_800_000_000,
    });
    expect(extractTelegramCrmSentMessage(result, '40', {
      text: 'Здравствуйте',
      entities: [new Api.MessageEntityBold({ offset: 0, length: 12 })],
      replyToTelegramMessageId: 29,
    })).toMatchObject({
      telegramMessageId: 30,
      text: 'Здравствуйте',
      contentMetadata: { entities: [{ type: 'bold', offset: 0, length: 12 }], replyToTelegramMessageId: 29 },
    });
  });

  it('decodes the original keyboard style and icon from Telegram TL bytes', () => {
    const userId = BigInt(41) as never;
    const sourceId = BigInt(42) as never;
    const button = new Api.KeyboardButtonUrl({
      text: 'Open creative',
      url: 'https://example.test/post',
      style: new Api.KeyboardButtonStyle({ bgSuccess: true, icon: returnBigInt('1000') }),
    });
    const decoded = new BinaryReader(button.getBytes()).tgReadObject() as Api.KeyboardButtonUrl;
    const callback = new Api.KeyboardButtonCallback({ text: 'Bot action', data: Buffer.from('fixture') });
    const message = new Api.Message({
      groupedId: BigInt(1042) as never,
      id: 39, peerId: new Api.PeerUser({ userId }), message: 'Creative', date: 10,
      fwdFrom: new Api.MessageFwdHeader({ date: 9, fromId: new Api.PeerUser({ userId: sourceId }) }),
      replyMarkup: new Api.ReplyInlineMarkup({ rows: [new Api.KeyboardButtonRow({ buttons: [decoded, callback] })] }),
    });
    const updates = new Api.Updates({
      updates: [new Api.UpdateNewMessage({ message, pts: 10, ptsCount: 1 })],
      users: [new Api.User({ id: sourceId, firstName: 'Source', username: 'source_example' })],
      chats: [], date: 10, seq: 1,
    });
    expect(normalizeTelegramCrmRaw(updates)).toMatchObject([{
      type: 'message.new',
      message: { contentMetadata: {
        forwarded: { author: 'Source', username: 'source_example' },
        albumId: '1042',
        inlineLinks: [[
          { text: 'Open creative', url: 'https://example.test/post', style: 'success', iconCustomEmojiId: '1000' },
          { text: 'Bot action', telegramOnly: true },
        ]],
      } },
    }]);
  });

  it('keeps Telegram long identifiers as lossless strings', () => {
    const peer = parseTelegramCrmPeer(
      new Api.User({
        id: BigInt('9007199254740993123') as never,
        accessHash: BigInt('9007199254740993987') as never,
        username: 'updated_name',
      }),
    );

    expect(peer).toMatchObject({
      telegramUserId: '9007199254740993123',
      telegramAccessHash: '9007199254740993987',
      username: 'updated_name',
    });
  });

  it.each([
    { id: 777000, accessHash: 1 },
    { id: 11, accessHash: 1, self: true },
    { id: 12, accessHash: 1, deleted: true },
    { id: 13, accessHash: 1, support: true },
  ])('excludes service and non-private CRM users: %j', (input) => {
    expect(parseTelegramCrmPeer(new Api.User(input as never))).toBeNull();
  });

  it('uses Telegram’s inline photo for a username-less dialog', () => {
    const peer = parseTelegramCrmPeer(new Api.User({
      id: 10 as never,
      accessHash: 17 as never,
      firstName: 'Service account',
      photo: new Api.UserProfilePhoto({
        dcId: 1, photoId: 21 as never, strippedThumb: Buffer.from([1, 8, 8, 0xff, 0x00]),
      }),
    }));
    expect(peer).toMatchObject({ username: null, photoUrl: expect.stringMatching(/^data:image\/jpeg;base64,/) });
  });

  it('keeps an account-backed bot as a private Telegram peer', () => {
    expect(parseTelegramCrmPeer(new Api.User({ id: 10 as never, accessHash: 17 as never, bot: true, username: 'help_bot' })))
      .toMatchObject({ telegramUserId: '10', isBot: true, username: 'help_bot' });
  });

  it('normalizes the explicit gap signal and ignores short chat updates', () => {
    expect(normalizeTelegramCrmRaw(new Api.UpdatesTooLong())).toEqual([
      { type: 'sync.gap', reason: 'UPDATES_TOO_LONG' },
    ]);
    expect(
      normalizeTelegramCrmRaw(
        new Api.UpdateShortChatMessage({
          id: 1,
          fromId: 2 as never,
          chatId: 3 as never,
          message: 'group',
          pts: 4,
          ptsCount: 1,
          date: 5,
        }),
      ),
    ).toEqual([]);
  });

  it('round-trips offset peer cursor fields and rejects malformed cursors', () => {
    const cursor = {
      offsetDate: 10,
      offsetId: 20,
      offsetUserId: '9007199254740993',
      offsetAccessHash: '9007199254740997',
    };
    expect(
      decodeTelegramCrmDialogCursor(encodeTelegramCrmDialogCursor(cursor)),
    ).toEqual(cursor);
    expect(() => decodeTelegramCrmDialogCursor('not-json')).toThrow(
      BadRequestException,
    );
  });
});

describe('CRM live peer eligibility metadata', () => {
  it('uses the raw users policy and a bounded known-user cache without dropping absent or incomplete legitimate users', () => {
    const excluded = new Set<string>();
    const message = (id: number) =>
      new Api.UpdateNewMessage({
        message: new Api.Message({
          id,
          peerId: new Api.PeerUser({ userId: id as never }),
          message: 'Private message',
          date: 1,
        }),
        pts: id,
        ptsCount: 1,
      });
    const raw = new Api.Updates({
      updates: [message(42), message(51), message(52), message(53)],
      chats: [],
      date: 1,
      seq: 1,
      users: [
        new Api.User({ id: 42 as never, accessHash: 420 as never, bot: true }),
        new Api.User({ id: 52 as never }),
        new Api.UserEmpty({ id: 53 as never }),
      ],
    });
    expect(normalizeTelegramCrmRaw(raw, excluded)).toHaveLength(4);
    expect(normalizeTelegramCrmRaw(message(42), excluded)).toHaveLength(1);
    expect(normalizeTelegramCrmRaw(message(777000), excluded)).toEqual([]);
    const many = new Api.Updates({
      updates: [message(10000)],
      chats: [],
      date: 2,
      seq: 2,
      users: Array.from(
        { length: 1100 },
        (_, index) =>
          new Api.User({
            id: (10000 + index) as never,
            accessHash: index as never,
            deleted: true,
          }),
      ),
    });
    expect(normalizeTelegramCrmRaw(many, excluded)).toEqual([]);
    expect(excluded.size).toBeLessThanOrEqual(1024);
    expect(normalizeTelegramCrmRaw(message(777000), excluded)).toEqual([]);
    expect(normalizeTelegramCrmRaw(message(51), excluded)).toHaveLength(1);
  });
});

it.each([
  new Api.UpdateDialogFilters(),
  new Api.UpdateDialogFilter({ id: 9 }),
  new Api.UpdateDialogFilterOrder({ order: [9, 3] }),
  new Api.UpdateFolderPeers({
    folderPeers: [
      new Api.FolderPeer({
        peer: new Api.PeerUser({ userId: 42 as never }),
        folderId: 1,
      }),
    ],
    pts: 1,
    ptsCount: 0,
  }),
  new Api.UpdateNotifySettings({
    peer: new Api.NotifyUsers(),
    notifySettings: new Api.PeerNotifySettings({}),
  }),
])(
  'turns Telegram folder and rule changes into account metadata refresh signals',
  (update) => {
    expect(normalizeTelegramCrmRaw(update)).toEqual([
      update instanceof Api.UpdateFolderPeers
        ? {
            type: 'folders.changed',
            telegramUserIds: ['42'],
            sequence: { pts: 1, ptsCount: 0 },
          }
        : { type: 'folders.changed' },
    ]);
  },
);

it('ignores channel-only notification and archive changes', () => {
  const channel = new Api.PeerChannel({ channelId: 42 as never });
  expect(
    normalizeTelegramCrmRaw(
      new Api.UpdateNotifySettings({
        peer: new Api.NotifyPeer({ peer: channel }),
        notifySettings: new Api.PeerNotifySettings({}),
      }),
    ),
  ).toEqual([]);
  expect(
    normalizeTelegramCrmRaw(
      new Api.UpdateFolderPeers({
        folderPeers: [new Api.FolderPeer({ peer: channel, folderId: 1 })],
        pts: 1,
        ptsCount: 0,
      }),
    ),
  ).toEqual([
    {
      type: 'folders.changed',
      telegramUserIds: [],
      sequence: { pts: 1, ptsCount: 0 },
    },
  ]);
});
