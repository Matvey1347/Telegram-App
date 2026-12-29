import { Api } from 'telegram';
import { returnBigInt } from 'telegram/Helpers';
import { TelegramMtprotoClient } from './telegram-mtproto.client';
import { readTelegramHistoryFromCutoff } from './telegram-history-cutoff';

const from = new Date('2026-11-01T00:00:00Z');
const recent = (id: number) => ({
  id,
  date: Math.floor(from.getTime() / 1000) + id,
  message: `Post ${id}`,
});
const old = { id: 1, date: Math.floor(from.getTime() / 1000) - 1 };
const credentials = {
  apiId: '1',
  apiHash: 'hash',
  session: 'session',
  channelRef: 'channel',
};
function transport() {
  const client = new TelegramMtprotoClient();
  const remote = {
    getEntity: jest.fn().mockResolvedValue({ id: 123 }),
    getInputEntity: jest.fn().mockResolvedValue({ id: 123 }),
    getMessages: jest.fn().mockResolvedValue([]),
    invoke: jest.fn().mockResolvedValue({ messages: [] }),
  };
  jest
    .spyOn(client as never, 'createClient' as never)
    .mockResolvedValue(remote as never);
  const close = jest
    .spyOn(client as never, 'closeClient' as never)
    .mockResolvedValue(undefined as never);
  return { client, remote, close };
}

describe('Telegram history completeness transport', () => {
  it('marks a Telegram service event so it is not mistaken for a post', async () => {
    const { client, remote } = transport();
    remote.getMessages.mockResolvedValue([
      new Api.MessageService({
        id: 9,
        date: Math.floor(from.getTime() / 1000) + 10,
        peerId: new Api.PeerChannel({ channelId: returnBigInt(123) }),
        action: new Api.MessageActionPinMessage(),
      }),
      old,
    ]);
    const result = await client.getManagedPostMessages({
      ...credentials,
      publishedMessageIds: [],
      scheduledMessageIds: [],
      recentPublishedFrom: from,
    });
    expect(result.recentPublished[0]).toMatchObject({
      id: '9',
      isService: true,
    });
  });
  it('does not claim complete history when a returned message has no date', async () => {
    const { client, remote } = transport();
    remote.getMessages.mockResolvedValue([{ id: 4 }]);
    const result = await client.getManagedPostMessages({
      ...credentials,
      publishedMessageIds: [],
      scheduledMessageIds: [],
      recentPublishedFrom: from,
    });
    expect(result.recentPublishedComplete).toBe(false);
  });

  it('does not claim complete history when a returned date is invalid', async () => {
    let complete = true;
    await readTelegramHistoryFromCutoff(
      () => Promise.resolve([{ id: 1, date: 'invalid' }]),
      {
        postsFrom: from,
        onComplete: (value) => {
          complete = value;
        },
      },
      {
        maxPostBackfillLimit: 10,
        pageSize: 10,
        toFiniteNumber: Number,
        toTelegramDate: () => new Date('invalid'),
      },
    );
    expect(complete).toBe(false);
  });

  it('rejects a strict scheduled-ID response with an unrelated empty message', async () => {
    const { client, remote } = transport();
    remote.invoke.mockResolvedValue({
      messages: [new Api.MessageEmpty({ id: 124 })],
    });
    await expect(
      client.getScheduledMessagesByIds({
        ...credentials,
        messageIds: ['123'],
        requireCompleteResponse: true,
      }),
    ).rejects.toThrow('unexpected scheduled message');
  });

  it('treats a link preview as text and a photo as media in scheduled and channel reads', async () => {
    const { client, remote } = transport();
    const messages = [
      { ...recent(4), media: { className: 'MessageMediaWebPage' } },
      { ...recent(5), media: { className: 'MessageMediaPhoto' } },
    ];
    remote.invoke.mockResolvedValue({ messages });
    remote.getMessages.mockResolvedValue(messages);
    const scheduled = await client.getScheduledHistory(credentials);
    const channel = await client.getChannelPostsMetrics(credentials);
    expect(scheduled.map((message) => message.hasMedia)).toEqual([false, true]);
    expect(channel.map((message) => message.hasMedia)).toEqual([false, true]);
  });

  it('marks a history crossing the requested cutoff complete', async () => {
    const { client, remote } = transport();
    remote.getMessages.mockResolvedValue([recent(4), old]);
    const result = await client.getManagedPostMessages({
      ...credentials,
      publishedMessageIds: [],
      scheduledMessageIds: [],
      recentPublishedFrom: from,
    });
    expect(result.recentPublishedComplete).toBe(true);
    expect(result.recentPublished.map((message) => message.id)).toEqual(['4']);
  });

  it('marks an exhausted empty history complete but an unbounded preview incomplete', async () => {
    const { client } = transport();
    const input = {
      ...credentials,
      publishedMessageIds: [],
      scheduledMessageIds: [],
    };
    expect(
      (
        await client.getManagedPostMessages({
          ...input,
          recentPublishedFrom: from,
        })
      ).recentPublishedComplete,
    ).toBe(true);
    expect(
      (await client.getManagedPostMessages(input)).recentPublishedComplete,
    ).toBe(false);
  });

  it('does not prove absence when the 500-message limit is reached', async () => {
    const { client, remote } = transport();
    remote.getMessages.mockImplementation(
      (_entity: unknown, params: { limit: number; offsetId: number }) => {
        const start = params.offsetId || 1000;
        return Promise.resolve(
          Array.from({ length: params.limit }, (_, index) =>
            recent(start - index - 1),
          ),
        );
      },
    );
    const result = await client.getManagedPostMessages({
      ...credentials,
      publishedMessageIds: [],
      scheduledMessageIds: [],
      recentPublishedFrom: from,
    });
    expect(result.recentPublished).toHaveLength(500);
    expect(result.recentPublishedComplete).toBe(false);
  });

  it.each([{}, { messages: null }, { messages: [{}] }])(
    'rejects an incomplete scheduled queue response: %j',
    async (response) => {
      const { client, remote, close } = transport();
      remote.invoke.mockResolvedValue(response);
      await expect(client.getScheduledHistory(credentials)).rejects.toThrow(
        'complete scheduled queue',
      );
      expect(close).toHaveBeenCalled();
    },
  );

  it('rejects a sliced queue whose count exceeds returned messages', async () => {
    const { client, remote } = transport();
    remote.invoke.mockResolvedValue(
      new Api.messages.MessagesSlice({
        count: 2,
        messages: [],
        topics: [],
        chats: [],
        users: [],
      }),
    );
    await expect(client.getScheduledHistory(credentials)).rejects.toThrow(
      'complete scheduled queue',
    );
  });

  it('rejects a publishing queue read before retrieving the queue when posting is unavailable', async () => {
    const { client, remote } = transport();
    await expect(
      client.getScheduledHistory({
        ...credentials,
        requirePostingAccess: true,
      }),
    ).rejects.toThrow('posting rights');
    expect(remote.invoke).not.toHaveBeenCalled();
  });

  it('distinguishes scheduled photos and link targets with the same visible caption', async () => {
    const { client, remote } = transport();
    remote.getInputEntity.mockResolvedValue(
      new Api.InputPeerChannel({
        channelId: returnBigInt(123),
        accessHash: returnBigInt(1),
      }),
    );
    async function read(
      photoId: number,
      url: string,
      fileReference: number,
      livePhoto = false,
    ) {
      remote.invoke.mockResolvedValue({
        messages: [
          new Api.Message({
            id: 17,
            peerId: new Api.PeerChannel({ channelId: returnBigInt(123) }),
            date: 1_800_000_000,
            message: 'Link',
            entities: [
              new Api.MessageEntityTextUrl({ offset: 0, length: 4, url }),
            ],
            media: new Api.MessageMediaPhoto({
              livePhoto,
              photo: new Api.Photo({
                id: returnBigInt(photoId),
                accessHash: returnBigInt(1),
                fileReference: Buffer.from([fileReference]),
                date: 1_800_000_000,
                dcId: 1,
                sizes: [],
              }),
            }),
          }),
        ],
      });
      const [message] = await client.getScheduledHistory({
        ...credentials,
        cancellationIdentityForIds: ['17'],
      });
      return message;
    }
    const original = await read(321, 'https://example.invalid/original', 1);
    expect(original.cancellationIdentity).toMatch(/^[a-f0-9]{64}$/);
    expect(
      (await read(321, 'https://example.invalid/original', 2))
        .cancellationIdentity,
    ).toBe(original.cancellationIdentity);
    expect(
      (await read(322, 'https://example.invalid/original', 1))
        .cancellationIdentity,
    ).not.toBe(original.cancellationIdentity);
    expect(
      (await read(321, 'https://example.invalid/changed', 1))
        .cancellationIdentity,
    ).not.toBe(original.cancellationIdentity);
    expect(
      (await read(321, 'https://example.invalid/original', 1, true))
        .cancellationIdentity,
    ).toBeUndefined();
  });

  it('rechecks the original on the deleting connection after local fencing', async () => {
    const { client, remote } = transport();
    const channelId = returnBigInt(123);
    const original = new Api.Message({
      id: 17,
      peerId: new Api.PeerChannel({ channelId }),
      date: 1_800_000_000,
      message: 'Link',
      entities: [
        new Api.MessageEntityTextUrl({
          offset: 0,
          length: 4,
          url: 'https://example.invalid/original',
        }),
      ],
    });
    let remoteMessage = original;
    remote.getInputEntity.mockResolvedValue(
      new Api.InputPeerChannel({ channelId, accessHash: returnBigInt(1) }),
    );
    remote.invoke.mockImplementation((request: unknown) =>
      request instanceof Api.messages.GetScheduledHistory
        ? Promise.resolve({ messages: [remoteMessage] })
        : Promise.reject(new Error('Deletion unexpectedly dispatched')),
    );
    const options = { ...credentials, cancellationIdentityForIds: ['17'] };
    const [prior] = await client.getScheduledHistory(options);
    expect(prior.cancellationIdentity).toBeDefined();
    remote.invoke.mockClear();
    const deletion = {
      ...credentials,
      messageIds: ['17'],
      scheduleAt: new Date(Date.now() + 300_000),
      beforeDelete: () => {
        remoteMessage = new Api.Message({
          id: original.id,
          peerId: new Api.PeerChannel({ channelId }),
          date: 1_800_000_000,
          message: original.message,
          entities: [
            new Api.MessageEntityTextUrl({
              offset: 0,
              length: 4,
              url: 'https://example.invalid/edited',
            }),
          ],
        });
        return Promise.resolve();
      },
      verifyBeforeDelete: (messages: { cancellationIdentity?: string }[]) => {
        if (messages[0]?.cancellationIdentity !== prior.cancellationIdentity)
          throw new Error('Original changed after preflight');
      },
    };
    await expect(client.deleteScheduledPost(deletion)).rejects.toThrow(
      'Original changed after preflight',
    );
    expect(remote.invoke).toHaveBeenCalledTimes(1);
    expect(remote.invoke).toHaveBeenCalledWith(
      expect.any(Api.messages.GetScheduledHistory),
    );
  });

  it('accepts an explicitly empty complete scheduled queue', async () => {
    const { client } = transport();
    await expect(client.getScheduledHistory(credentials)).resolves.toEqual([]);
  });
});

describe('bounded history pagination completeness', () => {
  const options = {
    maxPostBackfillLimit: 500,
    pageSize: 2,
    toFiniteNumber: (value: unknown) =>
      typeof value === 'number' ? value : null,
    toTelegramDate: (value: unknown) =>
      typeof value === 'number' ? new Date(value * 1000) : null,
  };
  it('reports a short final page complete', async () => {
    const read = jest
      .fn()
      .mockResolvedValueOnce([recent(5), recent(4)])
      .mockResolvedValueOnce([recent(3)]);
    const onComplete = jest.fn();
    const rows = await readTelegramHistoryFromCutoff<ReturnType<typeof recent>>(
      read,
      { postsFrom: from, onComplete },
      options,
    );
    expect(rows.map((row) => row.id)).toEqual([5, 4, 3]);
    expect(onComplete).toHaveBeenCalledWith(true);
  });

  it('stops repeated pages without claiming a complete history', async () => {
    const read = jest.fn().mockResolvedValue([recent(5), recent(4)]);
    const onComplete = jest.fn();
    await readTelegramHistoryFromCutoff(
      read,
      { postsFrom: from, onComplete },
      options,
    );
    expect(read).toHaveBeenCalledTimes(2);
    expect(onComplete).toHaveBeenCalledWith(false);
  });
});
