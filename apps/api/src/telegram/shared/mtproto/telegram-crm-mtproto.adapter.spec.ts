import { Api } from 'telegram';
import sharp from 'sharp';
import { CRM_FORWARD_PRESENTATION_VERSION } from '@telegram-system/shared';
import { returnBigInt } from 'telegram/Helpers';
import {
  closeTelegramMtprotoSession,
  createTelegramMtprotoSession,
} from '@api/telegram/shared/mtproto/telegram-mtproto-session.factory';
import { TelegramCrmMtprotoAdapter } from '@api/telegram/shared/mtproto/telegram-crm-mtproto.adapter';
import * as localStand from './telegram-mtproto-local-readonly';

jest.mock(
  '@api/telegram/shared/mtproto/telegram-mtproto-session.factory',
  () => ({
    createTelegramMtprotoSession: jest.fn(),
    closeTelegramMtprotoSession: jest.fn(),
  }),
);

describe('TelegramCrmMtprotoAdapter', () => {
  beforeEach(() => jest.clearAllMocks());

  it('passes a local manual text through the one-request transport gate', async () => {
    const invoke = jest
      .fn()
      .mockResolvedValue(
        new Api.UpdateShortSentMessage({ id: 6, pts: 1, ptsCount: 1, date: 2 }),
      );
    const client = { invoke };
    jest
      .mocked(createTelegramMtprotoSession)
      .mockResolvedValue(client as never);
    const gate = jest
      .spyOn(localStand, 'withLocalCrmManualSend')
      .mockImplementation(async (_client, _request, send) => send());
    try {
      const handle = await new TelegramCrmMtprotoAdapter().open({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
      });
      await handle.sendText({
        telegramUserId: '42',
        telegramAccessHash: '99',
        text: 'hello',
        randomId: 123n,
        localManual: true,
      });
      expect(gate).toHaveBeenCalledTimes(1);
      expect(invoke).toHaveBeenCalledTimes(1);
    } finally {
      gate.mockRestore();
    }
  });

  it.each([
    { code: 420, errorMessage: 'FLOOD_WAIT_300', rejected: true },
    { code: 500, errorMessage: 'INTERNAL', rejected: undefined },
    { code: 400, errorMessage: 'RANDOM_ID_DUPLICATE', rejected: undefined },
  ])('marks a text as refused only when $errorMessage proves it', async ({ rejected, ...rpc }) => {
    const invoke = jest.fn().mockRejectedValue(Object.assign(new Error(rpc.errorMessage), rpc));
    jest.mocked(createTelegramMtprotoSession).mockResolvedValue({ invoke } as never);
    const handle = await new TelegramCrmMtprotoAdapter().open({ apiId: '1', apiHash: 'hash', session: 'session' });
    const error: unknown = await handle
      .sendText({ telegramUserId: '42', telegramAccessHash: '99', text: 'hello', randomId: 1n })
      .catch((reason: unknown) => reason);
    expect((error as { explicitRejected?: boolean }).explicitRejected).toBe(rejected);
  });

  it.each([
    { bot: true, self: false, expected: 'BOT' },
    { bot: false, self: true, expected: 'SELF' },
    { bot: false, self: false, expected: 'PERSON' },
  ])('returns Telegram peer type $expected from the existing presence request', async ({ bot, self, expected }) => {
    const userId = returnBigInt(42);
    const invoke = jest.fn().mockResolvedValue([
      new Api.User({ id: userId, bot, self, username: 'updates', status: new Api.UserStatusRecently({}) }),
    ]);
    jest.mocked(createTelegramMtprotoSession).mockResolvedValue({ invoke } as never);
    const handle = await new TelegramCrmMtprotoAdapter().open({ apiId: '1', apiHash: 'hash', session: 'session' });
    expect(await handle.peerPresence?.({ telegramUserId: '42', telegramAccessHash: '99' })).toEqual({
      peerKind: expected,
      presence: bot ? null : { kind: 'presence', state: 'RECENTLY', at: null },
    });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke.mock.calls[0][0]).toBeInstanceOf(Api.users.GetUsers);
  });

  it.each(['filtered-only', 'oldest-filtered'])(
    'advances a full %s history page by raw Telegram IDs',
    async (kind) => {
      const privateMessage = (id: number) =>
        new Api.Message({
          id,
          peerId: new Api.PeerUser({ userId: 42 as never }),
          message: 'History text',
          date: 1,
        });
      const client = {
        invoke: jest
          .fn()
          .mockResolvedValueOnce({ users: [], chats: [], messages: [
            kind === 'filtered-only'
              ? new Api.MessageEmpty({ id: 12 })
              : privateMessage(12),
            new Api.MessageEmpty({ id: 11 }),
          ] })
          .mockResolvedValueOnce({ users: [], chats: [], messages: [privateMessage(10)] }),
      };
      jest
        .mocked(createTelegramMtprotoSession)
        .mockResolvedValue(client as never);
      const handle = await new TelegramCrmMtprotoAdapter().open({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
      });
      const page = await handle.getHistory({
        telegramUserId: '42',
        telegramAccessHash: '99',
        limit: 2,
      });
      expect(page).toMatchObject({
        exhausted: false,
        nextBeforeTelegramMessageId: 11,
      });
      expect(page.messages).toHaveLength(kind === 'filtered-only' ? 0 : 1);
      const next = await handle.getHistory({
        telegramUserId: '42',
        telegramAccessHash: '99',
        beforeTelegramMessageId: page.nextBeforeTelegramMessageId,
        limit: 2,
      });
      expect(next).toMatchObject({
        exhausted: true,
        nextBeforeTelegramMessageId: null,
        messages: [{ telegramMessageId: 10 }],
      });
      expect(client.invoke).toHaveBeenLastCalledWith(expect.objectContaining({ limit: 2, offsetId: 11 }));
    },
  );

  it.each([
    { ids: [0, -1], before: undefined },
    { ids: [12, 13], before: 12 },
  ])(
    'rejects a full history page that cannot advance its cursor %#',
    async ({ ids, before }) => {
      const client = {
        invoke: jest.fn().mockResolvedValue({ users: [], chats: [], messages: ids.map((id) => ({ id })) }),
      };
      jest
        .mocked(createTelegramMtprotoSession)
        .mockResolvedValue(client as never);
      const handle = await new TelegramCrmMtprotoAdapter().open({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
      });
      await expect(
        handle.getHistory({
          telegramUserId: '42',
          telegramAccessHash: '99',
          beforeTelegramMessageId: before,
          limit: 2,
        }),
      ).rejects.toThrow('CRM_HISTORY_CURSOR_UNAVAILABLE');
      expect(client.invoke).toHaveBeenCalledTimes(1);
    },
  );

  it('retries a failed avatar download and reuses the result for the same minimal peer', async () => {
    const customerId = returnBigInt(42);
    const sourceId = returnBigInt(51);
    const photoId = returnBigInt(61);
    const forward = (id: number, fwdFrom: Api.MessageFwdHeader) => new Api.Message({
      id, peerId: new Api.PeerUser({ userId: customerId }), date: 2, fwdFrom,
    });
    const identified = new Api.MessageFwdHeader({ fromId: new Api.PeerUser({ userId: sourceId }), date: 1 });
    const downloadFile = jest.fn().mockRejectedValueOnce(new Error('Telegram photo temporarily unavailable')).mockResolvedValue(
      await sharp({ create: { width: 64, height: 64, channels: 3, background: '#3579ab' } }).png().toBuffer(),
    );
    const invoke = jest.fn().mockResolvedValue({
      users: [new Api.User({
        id: sourceId, firstName: 'Analytics Bot', min: true,
        photo: new Api.UserProfilePhoto({ photoId, dcId: 1 }),
      })],
      chats: [],
      messages: [forward(9, identified), forward(8, identified), forward(7, new Api.MessageFwdHeader({ fromName: 'Hidden sender', date: 1 }))],
    });
    jest.mocked(createTelegramMtprotoSession).mockResolvedValue({ invoke, downloadFile } as never);
    const handle = await new TelegramCrmMtprotoAdapter().open({ apiId: '1', apiHash: 'hash', session: 'session' });
    const input = { telegramUserId: '42', telegramAccessHash: '99', includeForwardAvatars: true };
    const unavailable = await handle.getHistory(input);
    expect(unavailable.messages[0].contentMetadata?.forwarded).toMatchObject({ author: 'Analytics Bot' });
    expect(unavailable.messages[0].contentMetadata?.forwarded).not.toHaveProperty('avatarPresentation');
    expect(
      unavailable.messages[0].contentMetadata?.telegramForwardVersion,
    ).toBeLessThan(CRM_FORWARD_PRESENTATION_VERSION);
    const page = await handle.getHistory(input);
    const metadata = page.messages.map(({ contentMetadata }) => contentMetadata);
    expect(metadata[0]).toMatchObject({ telegramForwardVersion: CRM_FORWARD_PRESENTATION_VERSION, forwarded: {
      author: 'Analytics Bot', avatarPresentation: { type: 'image', url: expect.stringMatching(/^data:image\/webp;base64,/) },
    } });
    expect(metadata[1]).toEqual(metadata[0]);
    expect(metadata[2]?.forwarded).toEqual({ author: 'Hidden sender', date: new Date(1000).toISOString() });
    expect(downloadFile).toHaveBeenCalledWith(expect.objectContaining({
      peer: expect.any(Api.InputPeerUserFromMessage), photoId, big: false,
    }), expect.objectContaining({ dcId: 1 }));
    await handle.getHistory(input);
    expect(downloadFile).toHaveBeenCalledTimes(2);
  });

  it('keeps the original promo sender and link rows when repairing saved history', async () => {
    const customerId = returnBigInt(42);
    const sourceId = returnBigInt(51);
    const message = new Api.Message({
      id: 8,
      peerId: new Api.PeerUser({ userId: customerId }),
      message: 'Original caption',
      date: 2,
      fwdFrom: new Api.MessageFwdHeader({
        fromId: new Api.PeerUser({ userId: sourceId }), date: 1,
      }),
      replyMarkup: new Api.ReplyInlineMarkup({ rows: [
        new Api.KeyboardButtonRow({ buttons: [
          new Api.KeyboardButtonUrl({ text: 'Open channel', url: 'https://t.me/example' }),
        ] }),
      ] }),
    });
    const invoke = jest.fn().mockResolvedValue({
      users: [
        new Api.User({ id: customerId, status: new Api.UserStatusRecently({}) }),
        new Api.User({ id: sourceId, firstName: 'Promo bot', username: 'example_bot' }),
      ],
      chats: [],
      messages: [message],
    });
    jest.mocked(createTelegramMtprotoSession).mockResolvedValue({ invoke } as never);
    const handle = await new TelegramCrmMtprotoAdapter().open({ apiId: '1', apiHash: 'hash', session: 'session' });

    const page = await handle.getHistory({ telegramUserId: '42', telegramAccessHash: '99' });

    expect(page).toMatchObject({
      presence: { kind: 'presence', state: 'RECENTLY' },
      messages: [{
        text: 'Original caption',
        contentMetadata: {
          telegramForwardVersion: 2,
          forwarded: { author: 'Promo bot', username: 'example_bot' },
          inlineLinks: [[{ text: 'Open channel', url: 'https://t.me/example' }]],
        },
      }],
    });
  });

  it.each([true, false])('downloads a private profile once per photo version (bot=%s)', async (bot) => {
    const entity = new Api.User({
      id: returnBigInt(51), accessHash: returnBigInt(99), bot,
      photo: new Api.UserProfilePhoto({ photoId: returnBigInt(11), dcId: 1 }),
    });
    const image = await sharp({ create: { width: 160, height: 160, channels: 3, background: 'orange' } }).jpeg().toBuffer();
    const downloadFile = jest.fn().mockResolvedValue(image);
    jest.mocked(createTelegramMtprotoSession).mockResolvedValue({
      getDialogs: jest.fn().mockResolvedValue([{ entity, id: entity.id }]),
      invoke: jest.fn().mockImplementation((request) => request instanceof Api.messages.GetHistory
        ? { users: [entity], chats: [], messages: [] }
        : new Api.messages.DialogFilters({ filters: [] })),
      downloadFile,
    } as never);
    const handle = await new TelegramCrmMtprotoAdapter().open({ apiId: '1', apiHash: 'hash', session: 'session' });
    const { dialogs } = await handle.listPrivateDialogs({ limit: 10 });
    const photo = dialogs[0]?.peer.photoUrl;
    expect(photo).toMatch(/^data:image\/webp;base64,/);
    await expect(sharp(Buffer.from(photo!.split(',')[1], 'base64')).metadata()).resolves.toMatchObject({ width: 96, height: 96 });
    await expect(handle.getHistory({
      telegramUserId: '51', telegramAccessHash: '99', includePeerPhoto: true,
    })).resolves.toMatchObject({ peerPhotoUrl: photo });
    expect(downloadFile).toHaveBeenCalledTimes(1);
  });

  it('preserves a Telegram fallback after a failed download and cools down retries', async () => {
    const entity = new Api.User({
      id: returnBigInt(51), accessHash: returnBigInt(99), username: 'fallback_test',
      photo: new Api.UserProfilePhoto({ photoId: returnBigInt(11), dcId: 1 }),
    });
    const downloadFile = jest.fn().mockRejectedValue(new Error('Telegram unavailable'));
    jest.mocked(createTelegramMtprotoSession).mockResolvedValue({
      getDialogs: jest.fn().mockResolvedValue([{ entity, id: entity.id }]),
      invoke: jest.fn().mockResolvedValue(new Api.messages.DialogFilters({ filters: [] })),
      downloadFile,
    } as never);
    const handle = await new TelegramCrmMtprotoAdapter().open({ apiId: '1', apiHash: 'hash', session: 'session' });
    for (let pass = 0; pass < 2; pass++) {
      const { dialogs } = await handle.listPrivateDialogs({ limit: 10 });
      expect(dialogs[0]?.peer.photoUrl).toBe('https://t.me/i/userpic/320/fallback_test.jpg');
    }
    expect(downloadFile).toHaveBeenCalledTimes(1);
  });

  it('closes one opened transport exactly once even under concurrent cleanup', async () => {
    const client = {
      addEventHandler: jest.fn(),
      removeEventHandler: jest.fn(),
    };
    jest
      .mocked(createTelegramMtprotoSession)
      .mockResolvedValue(client as never);
    jest.mocked(closeTelegramMtprotoSession).mockResolvedValue(undefined);
    const adapter = new TelegramCrmMtprotoAdapter();

    const handle = await adapter.open({
      apiId: '1',
      apiHash: 'hash',
      session: 'session',
    });
    await Promise.all([handle.close(), handle.close()]);

    expect(createTelegramMtprotoSession).toHaveBeenCalledWith(
      {
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
        localStandUse: 'crm-read',
      },
      undefined,
      false,
      undefined,
      true,
    );
    expect(closeTelegramMtprotoSession).toHaveBeenCalledTimes(1);
    expect(closeTelegramMtprotoSession).toHaveBeenCalledWith(client);
  });

  it('sends real reply IDs and refuses a missing original before SendMessage', async () => {
    const original = new Api.Message({
      id: 5,
      peerId: new Api.PeerUser({ userId: 42 as never }),
      message: 'original',
      date: 1,
    });
    const invoke = jest
      .fn<Promise<Api.TypeUpdates>, [Api.AnyRequest]>()
      .mockResolvedValue(
        new Api.UpdateShortSentMessage({ id: 6, pts: 1, ptsCount: 1, date: 2 }),
      );
    const client = {
      getMessages: jest.fn().mockResolvedValue([original]),
      invoke,
    };
    jest
      .mocked(createTelegramMtprotoSession)
      .mockResolvedValue(client as never);
    const handle = await new TelegramCrmMtprotoAdapter().open({
      apiId: '1',
      apiHash: 'hash',
      session: 'session',
    });
    await handle.sendText({
      telegramUserId: '42',
      telegramAccessHash: '99',
      text: '||secret||',
      randomId: 123n,
      replyToTelegramMessageId: 5,
    });
    expect(invoke.mock.calls[0][0]).toMatchObject({
      className: 'messages.SendMessage',
      message: 'secret',
      replyTo: { replyToMsgId: 5 },
    });
    client.getMessages.mockResolvedValue([]);
    await expect(
      handle.sendText({
        telegramUserId: '42',
        telegramAccessHash: '99',
        text: 'reply',
        randomId: 124n,
        replyToTelegramMessageId: 5,
      }),
    ).rejects.toThrow('REPLY_MESSAGE_UNAVAILABLE');
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('loads private users without GramJS migrated-dialog filtering and reports Telegram total', async () => {
    const user = new Api.User({
      id: 42 as never,
      accessHash: 420 as never,
      username: 'alice',
      firstName: 'Alice',
    });
    const message = new Api.Message({
      id: 7,
      peerId: new Api.PeerUser({ userId: 42 as never }),
      message: 'hello',
      date: 1_788_000_000,
    });
    const rows = Object.assign(
      [{ entity: user, message, id: 42, unreadCount: 3 }],
      { total: 17 },
    );
    const client = {
      getDialogs: jest.fn().mockResolvedValue(rows),
      invoke: jest
        .fn()
        .mockResolvedValue(new Api.messages.DialogFilters({ filters: [] })),
      addEventHandler: jest.fn(),
      removeEventHandler: jest.fn(),
    };
    jest
      .mocked(createTelegramMtprotoSession)
      .mockResolvedValue(client as never);
    const handle = await new TelegramCrmMtprotoAdapter().open({
      apiId: '1',
      apiHash: 'hash',
      session: 'session',
    });

    await expect(
      handle.listPrivateDialogs({ limit: 100 }),
    ).resolves.toMatchObject({
      scanned: 1,
      total: 17,
      dialogs: [
        expect.objectContaining({
          peer: expect.objectContaining({ username: 'alice' }) as unknown,
        }),
      ],
    });
    expect(client.getDialogs).toHaveBeenCalledWith(
      expect.objectContaining({ offsetDate: undefined }),
    );
    expect(client.getDialogs).toHaveBeenCalledWith(
      expect.not.objectContaining({ ignoreMigrated: true }),
    );
  });

  it('reads queued messages even when Telegram omits the optional outgoing flag', async () => {
    const peerId = new Api.PeerUser({ userId: 42 as never });
    const invoke = jest.fn().mockResolvedValue(new Api.messages.Messages({
      messages: [new Api.Message({ id: 71, date: 200, peerId }), new Api.MessageEmpty({ id: 72, peerId })],
      topics: [],
      users: [],
      chats: [],
    }));
    jest.mocked(createTelegramMtprotoSession).mockResolvedValue({ invoke } as never);
    const handle = await new TelegramCrmMtprotoAdapter().open({ apiId: '1', apiHash: 'hash', session: 'session' });

    await expect(handle.getScheduledMessageIds?.({ telegramUserId: '42', telegramAccessHash: '420' }))
      .resolves.toEqual([71]);
    expect(invoke).toHaveBeenCalledWith(expect.any(Api.messages.GetScheduledHistory));
  });

  it('carries the channel offset over pages without importing the channel as a client', async () => {
    const entity = new Api.Channel({ id: 52 as never, accessHash: 520 as never, title: 'Channel', photo: new Api.ChatPhotoEmpty(), date: 200 });
    const inputEntity = new Api.InputPeerChannel({ channelId: 52 as never, accessHash: 520 as never });
    const message = new Api.Message({ id: 17, date: 200, peerId: new Api.PeerChannel({ channelId: 52 as never }) });
    const rows = Object.assign([{ entity, inputEntity, message }], { total: 2 });
    const client = {
      getDialogs: jest.fn().mockResolvedValueOnce(rows).mockResolvedValueOnce([]),
      invoke: jest.fn().mockResolvedValue(new Api.messages.DialogFilters({ filters: [] })),
      addEventHandler: jest.fn(),
      removeEventHandler: jest.fn(),
    };
    jest.mocked(createTelegramMtprotoSession).mockResolvedValue(client as never);
    const handle = await new TelegramCrmMtprotoAdapter().open({ apiId: '1', apiHash: 'hash', session: 'session' });

    const first = await handle.listPrivateDialogs({ limit: 1 });
    expect(first.dialogs).toEqual([]);
    expect(first.nextCursor).toBeTruthy();
    await handle.listPrivateDialogs({ limit: 1, cursor: first.nextCursor });
    expect(client.getDialogs).toHaveBeenLastCalledWith(expect.objectContaining({
      offsetId: 17,
      offsetPeer: expect.objectContaining({ className: 'InputPeerChannel' }),
    }));
  });

  it('maps an account dialog folder onto imported private dialogs', async () => {
    const user = new Api.User({
      id: 42 as never,
      accessHash: 420 as never,
      username: 'alice',
      contact: true,
    });
    const message = new Api.Message({
      id: 7,
      peerId: new Api.PeerUser({ userId: 42 as never }),
      message: 'hello',
      date: 1_788_000_000,
    });
    const folder = new Api.DialogFilter({
      id: 9,
      title: new Api.TextWithEntities({ text: 'Customers', entities: [] }),
      emoticon: '🤝',
      color: 3,
      contacts: true,
      excludeRead: true,
      pinnedPeers: [],
      includePeers: [],
      excludePeers: [],
    });
    const client = {
      getDialogs: jest.fn().mockResolvedValue(
        Object.assign([{ entity: user, message, id: 42, unreadCount: 0 }], {
          total: 1,
        }),
      ),
      invoke: jest
        .fn()
        .mockResolvedValue(
          new Api.messages.DialogFilters({ filters: [folder] }),
        ),
      addEventHandler: jest.fn(),
      removeEventHandler: jest.fn(),
    };
    jest
      .mocked(createTelegramMtprotoSession)
      .mockResolvedValue(client as never);

    const handle = await new TelegramCrmMtprotoAdapter().open({
      apiId: '1',
      apiHash: 'hash',
      session: 'session',
    });

    await expect(
      handle.listPrivateDialogs({ limit: 100 }),
    ).resolves.toMatchObject({
      folders: [
        {
          id: 9,
          title: 'Customers',
          emoticon: '🤝',
          color: 3,
          excludeRead: true,
          emojiPresentation: { type: 'unicode', value: '🤝' },
        },
      ],
      dialogs: [
        expect.objectContaining({ folderIds: [], folderMembershipIds: [9] }),
      ],
    });
    await handle.listPrivateDialogs({ limit: 100 });
    expect(client.invoke).toHaveBeenCalledTimes(2);
  });

  it('fails the import instead of silently omitting Telegram folder tags', async () => {
    const user = new Api.User({
      id: 42 as never,
      accessHash: 420 as never,
    });
    const client = {
      getDialogs: jest
        .fn()
        .mockResolvedValue(
          Object.assign([{ entity: user, id: 42 }], { total: 1 }),
        ),
      invoke: jest.fn().mockRejectedValue(new Error('FOLDER_FETCH_FAILED')),
      addEventHandler: jest.fn(),
      removeEventHandler: jest.fn(),
    };
    jest
      .mocked(createTelegramMtprotoSession)
      .mockResolvedValue(client as never);
    const handle = await new TelegramCrmMtprotoAdapter().open({
      apiId: '1',
      apiHash: 'hash',
      session: 'session',
    });

    await expect(handle.listPrivateDialogs({ limit: 100 })).rejects.toThrow(
      'FOLDER_FETCH_FAILED',
    );
  });

  it('returns only eligible users referenced by normalized private updates', async () => {
    const difference = new Api.updates.Difference({
      newMessages: [
        new Api.Message({
          id: 101,
          peerId: new Api.PeerUser({ userId: 42 as never }),
          message: 'private',
          date: 1_788_000_000,
        }),
        new Api.Message({
          id: 102,
          peerId: new Api.PeerChannel({ channelId: 900 as never }),
          message: 'channel',
          date: 1_788_000_001,
        }),
      ],
      newEncryptedMessages: [],
      otherUpdates: [
        new Api.UpdateReadHistoryInbox({
          peer: new Api.PeerChat({ chatId: 700 as never }),
          maxId: 90,
          stillUnreadCount: 0,
          pts: 11,
          ptsCount: 1,
        }),
      ],
      chats: [],
      users: [
        new Api.User({
          id: 42 as never,
          accessHash: 420 as never,
          username: 'referenced',
        }),
        new Api.User({
          id: 43 as never,
          accessHash: 430 as never,
          username: 'eligible_but_unreferenced',
        }),
        new Api.User({
          id: 44 as never,
          accessHash: 440 as never,
          username: 'bot_user',
          bot: true,
        }),
      ],
      state: new Api.updates.State({
        pts: 12,
        qts: 0,
        date: 1_788_000_002,
        seq: 5,
        unreadCount: 0,
      }),
    });
    const client = {
      invoke: jest.fn().mockResolvedValue(difference),
      addEventHandler: jest.fn(),
      removeEventHandler: jest.fn(),
    };
    jest
      .mocked(createTelegramMtprotoSession)
      .mockResolvedValue(client as never);
    jest.mocked(closeTelegramMtprotoSession).mockResolvedValue(undefined);
    const adapter = new TelegramCrmMtprotoAdapter();
    const handle = await adapter.open({
      apiId: '1',
      apiHash: 'hash',
      session: 'session',
    });

    const result = await handle.getDifference({
      pts: 10,
      qts: 0,
      date: 1_787_999_999,
      seq: 4,
    });

    expect(client.invoke.mock.calls[0][0]).toMatchObject({
      ptsLimit: 500,
      ptsTotalLimit: undefined,
    });

    expect(result.peers).toEqual([
      expect.objectContaining({
        telegramUserId: '42',
        username: 'referenced',
      }),
    ]);
    expect(result.updates).toHaveLength(1);
    expect(result.updates[0]).toMatchObject({
      type: 'message.new',
      message: { telegramUserId: '42' },
    });
    await handle.close();
  });
});

describe('CRM difference intentionally excluded Telegram users', () => {
  it.each(['self', 'deleted', 'support', 'service'] as const)(
    'does not let %s traffic poison recovery, while retaining incomplete and unknown legitimate peers',
    async (kind) => {
      const excludedId = kind === 'service' ? 777000 : 88;
      const privateMessage = (id: number) =>
        new Api.Message({
          id,
          peerId: new Api.PeerUser({ userId: id as never }),
          message: 'Incoming private message',
          date: 1,
        });
      const difference = new Api.updates.Difference({
        newMessages: [excludedId, 42, 51, 52, 53].map(privateMessage),
        newEncryptedMessages: [],
        chats: [],
        users: [
          new Api.User({
            id: excludedId as never,
            accessHash: 880 as never,
            ...(kind === 'service' ? {} : { [kind]: true }),
          }),
          new Api.User({ id: 42 as never, accessHash: 420 as never }),
          new Api.User({ id: 52 as never, firstName: 'Partial user' }),
          new Api.UserEmpty({ id: 53 as never }),
        ],
        otherUpdates: [
          new Api.UpdateEditMessage({
            message: privateMessage(excludedId),
            pts: 19,
            ptsCount: 1,
          }),
          new Api.UpdateReadHistoryInbox({
            peer: new Api.PeerUser({ userId: excludedId as never }),
            maxId: 100,
            stillUnreadCount: 0,
            pts: 20,
            ptsCount: 1,
          }),
          new Api.UpdateUserName({
            userId: excludedId as never,
            firstName: 'Changed',
            lastName: '',
            usernames: [],
          }),
          new Api.UpdateDeleteMessages({
            messages: [91],
            pts: 21,
            ptsCount: 1,
          }),
        ],
        state: new Api.updates.State({
          pts: 21,
          qts: 0,
          date: 2,
          seq: 3,
          unreadCount: 0,
        }),
      });
      let rawHandler: ((raw: unknown) => void) | undefined;
      const client = {
        invoke: jest.fn().mockResolvedValue(difference),
        addEventHandler: jest.fn((handler: (raw: unknown) => void) => {
          rawHandler = handler;
        }),
        removeEventHandler: jest.fn(),
      };
      jest
        .mocked(createTelegramMtprotoSession)
        .mockResolvedValue(client as never);
      const handle = await new TelegramCrmMtprotoAdapter().open({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
      });
      const result = await handle.getDifference({
        pts: 10,
        qts: 0,
        date: 1,
        seq: 1,
      });
      expect(result.checkpoint).toEqual({ pts: 21, qts: 0, date: 2, seq: 3 });
      expect(result.peers.map((peer) => peer.telegramUserId)).toEqual(['42']);
      expect(
        result.updates.flatMap((update) =>
          update.type === 'message.new' ? [update.message.telegramUserId] : [],
        ),
      ).toEqual(['42', '51', '52', '53']);
      expect(result.updates).toHaveLength(5);
      expect(result.updates.at(-1)).toMatchObject({
        type: 'message.deleted',
        telegramMessageIds: [91],
      });
      const received = jest.fn();
      const detach = handle.onUpdate(received);
      rawHandler?.(
        new Api.UpdateUserName({
          userId: excludedId as never,
          firstName: 'Another change',
          lastName: '',
          usernames: [],
        }),
      );
      rawHandler?.(
        new Api.UpdateNewMessage({
          message: privateMessage(excludedId),
          pts: 22,
          ptsCount: 1,
        }),
      );
      expect(received).not.toHaveBeenCalled();
      rawHandler?.(
        new Api.UpdateNewMessage({
          message: privateMessage(51),
          pts: 23,
          ptsCount: 1,
        }),
      );
      expect(received).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'message.new',
          message: expect.objectContaining({ telegramUserId: '51' }) as unknown,
        }),
      );
      detach();
      await handle.close();
    },
  );
});
