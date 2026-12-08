import { Api } from 'telegram';
import { TelegramMtprotoClient } from './telegram-mtproto.client';
import { readTelegramHistoryFromCutoff } from './telegram-history-cutoff';
import { TelegramMtprotoSessionPool } from './telegram-mtproto-session-pool';
import { telegramOperationSignal } from './telegram-operation-signal';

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
    getMe: jest.fn().mockResolvedValue({ id: 42 }),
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
  it('pins managed-post and scheduled-history reads to the authenticated sender and exact channel', async () => {
    const { client, remote } = transport();
    const channel = { telegramChatId: '123' };
    const resolve = jest
      .spyOn(client, 'resolveStoredChannel')
      .mockResolvedValue({ entity: { id: 123 }, peer: { id: 123 } } as never);
    const input = {
      ...credentials,
      channel,
      readOnly: true,
      expectedTelegramUserId: '42',
    };
    const history = {
      ...input,
      publishedMessageIds: [],
      scheduledMessageIds: [],
    };
    await client.getManagedPostMessages(history);
    await client.getScheduledHistory(input);
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(resolve).toHaveBeenCalledWith(remote, channel, true, true, false);
    resolve.mockClear();
    await expect(
      client.getManagedPostMessages({
        ...history,
        expectedTelegramUserId: '43',
      }),
    ).rejects.toThrow('original sender');
    await expect(
      client.getScheduledHistory({ ...input, expectedTelegramUserId: '43' }),
    ).rejects.toThrow('original sender');
    expect(resolve).not.toHaveBeenCalled();
  });

  it('checks the authenticated sender and uses access-only exact channel resolution for metrics', async () => {
    const { client, remote } = transport();
    const channel = { telegramChatId: '123' };
    const entity = { id: 123 };
    const resolve = jest
      .spyOn(client, 'resolveStoredChannel')
      .mockResolvedValue({ entity } as never);
    const input = {
      ...credentials,
      channel,
      readOnly: true,
      expectedTelegramUserId: '42',
      postLimit: 61,
    };
    await expect(client.getChannelPostsMetrics(input)).resolves.toEqual([]);
    expect(resolve).toHaveBeenCalledWith(remote, channel, true, true, false);
    expect(remote.getMessages).toHaveBeenCalledWith(entity, {
      limit: 61,
      offsetId: 0,
    });
    resolve.mockClear();
    remote.getMessages.mockClear();
    await expect(
      client.getChannelPostsMetrics({ ...input, expectedTelegramUserId: '43' }),
    ).rejects.toThrow('original sender');
    expect(resolve).not.toHaveBeenCalled();
    expect(remote.getMessages).not.toHaveBeenCalled();
  });

  it('does not resolve historical posts using a substituted account or join fallback', async () => {
    const { client, remote } = transport();
    const channel = { telegramChatId: '123' };
    const resolve = jest
      .spyOn(client, 'resolveStoredChannel')
      .mockResolvedValue({ entity: { id: 123 } } as never);
    const input = {
      ...credentials,
      channel,
      syncPosts: true,
      syncInviteLinks: false,
      readOnly: true,
      expectedTelegramUserId: '42',
      postLimit: 61,
    };
    await expect(client.getChannelHistorical(input)).resolves.toMatchObject({
      dailyStats: [],
    });
    expect(resolve).toHaveBeenCalledWith(remote, channel, true, true, false);
    resolve.mockClear();
    await expect(
      client.getChannelHistorical({ ...input, expectedTelegramUserId: '43' }),
    ).rejects.toThrow('original sender');
    expect(resolve).not.toHaveBeenCalled();
  });

  it('preserves account FloodWait during fenced media reads', async () => {
    const { client, remote } = transport();
    const channel = { telegramChatId: '123' };
    const resolve = jest
      .spyOn(client, 'resolveStoredChannel')
      .mockResolvedValue({ entity: { id: 123 } } as never);
    const error = new Error('FLOOD_WAIT_60');
    remote.getMessages.mockRejectedValue(error);
    await expect(
      client.downloadChannelMessagesMedia({
        ...credentials,
        channel,
        expectedTelegramUserId: '42',
        readOnly: true,
        messageIds: ['1'],
      }),
    ).rejects.toThrow('FLOOD_WAIT_60');
    expect(resolve).toHaveBeenCalledWith(remote, channel, true, true, false);
    expect(remote.getMessages).toHaveBeenCalledTimes(1);
  });

  it('reads exact published IDs without loading recent or scheduled history', async () => {
    const { client, remote } = transport();
    remote.getMessages.mockResolvedValue([recent(4)]);
    const result = await client.getManagedPostMessages({
      ...credentials,
      publishedMessageIds: ['4'],
      scheduledMessageIds: [],
      includeRecentPublished: false,
    });
    expect(result.published.map((message) => message.id)).toEqual(['4']);
    expect(result.recentPublished).toEqual([]);
    expect(remote.getMessages).toHaveBeenCalledTimes(1);
    expect(remote.getMessages).toHaveBeenCalledWith(expect.anything(), {
      ids: [4],
    });
    expect(remote.invoke).not.toHaveBeenCalled();
  });

  it('keeps a publication borrower alive when exact readback is cancelled', async () => {
    const { client, remote } = transport();
    const disconnect = jest.fn(async () => undefined);
    const pool = new TelegramMtprotoSessionPool<typeof remote>(disconnect);
    const open = async () => remote;
    const publication = await pool.acquire('shared', 'identity', open);
    jest
      .spyOn(client, 'createClient')
      .mockImplementation(((_params: unknown, signal: AbortSignal) =>
        pool.acquire('shared', 'identity', open, signal)) as never);
    jest.spyOn(client, 'closeClient').mockImplementation((async (
      borrower: typeof remote,
    ) => {
      await pool.close(borrower);
    }) as never);
    let started!: () => void;
    const reading = new Promise<void>((resolve) => {
      started = resolve;
    });
    remote.getMessages.mockImplementation(() => {
      started();
      return new Promise(() => undefined);
    });
    const controller = new AbortController();
    const readback = telegramOperationSignal.run(controller.signal, () =>
      client.getManagedPostMessages({
        ...credentials,
        publishedMessageIds: ['4'],
        scheduledMessageIds: [],
        includeRecentPublished: false,
      }),
    );
    const result = expect(readback).rejects.toThrow('timed out');
    await reading;
    controller.abort();
    try {
      await result;
      expect(disconnect).not.toHaveBeenCalled();
      await expect(publication.getMe()).resolves.toEqual({ id: 42 });
    } finally {
      await pool.close(publication);
    }
    expect(disconnect).toHaveBeenCalledTimes(1);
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

  it('validates the original sender on the same queue connection', async () => {
    const { client, remote } = transport();
    await expect(
      client.getScheduledHistory({
        ...credentials,
        expectedTelegramUserId: '43',
      }),
    ).rejects.toThrow('original sender');
    expect(remote.invoke).not.toHaveBeenCalled();
    await expect(
      client.getScheduledHistory({
        ...credentials,
        expectedTelegramUserId: '42',
      }),
    ).resolves.toEqual([]);
    expect(remote.invoke).toHaveBeenCalledTimes(1);
  });

  it('validates the original sender before exact schedule lookup or deletion', async () => {
    const { client, remote } = transport();
    const input = {
      ...credentials,
      expectedTelegramUserId: '43',
      messageIds: ['123'],
    };
    await expect(
      client.getScheduledMessagesByIds({
        ...input,
        requireCompleteResponse: true,
      }),
    ).rejects.toThrow('original sender');
    await expect(client.deleteScheduledPost(input)).rejects.toThrow(
      'original sender',
    );
    expect(remote.invoke).not.toHaveBeenCalled();
  });

  it('verifies the original sender before exact published identity reads', async () => {
    const { client, remote } = transport();
    await expect(
      client.getManagedPostMessages({
        ...credentials,
        publishedMessageIds: ['123'],
        scheduledMessageIds: [],
        expectedTelegramUserId: '43',
        recentPublishedFrom: from,
      }),
    ).rejects.toThrow('original sender');
    expect(remote.getMessages).not.toHaveBeenCalled();
  });

  it('fences a published deletion after connection/peer preparation, before the actual mutation', async () => {
    const { client, remote } = transport();
    const beforeMutation = jest
      .fn()
      .mockRejectedValue(new Error('Deletion claim expired'));
    await expect(
      client.deletePublishedMessages({
        ...credentials,
        messageIds: ['123'],
        beforeMutation,
      }),
    ).rejects.toThrow('Deletion claim expired');
    expect(remote.getInputEntity).toHaveBeenCalledTimes(1);
    expect(beforeMutation).toHaveBeenCalledTimes(1);
    expect(remote.invoke).not.toHaveBeenCalled();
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
