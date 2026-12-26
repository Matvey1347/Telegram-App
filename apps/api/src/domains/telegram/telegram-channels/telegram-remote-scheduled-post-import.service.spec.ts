// #9508: scheduled message ids are a separate Telegram id space, so their media
// must be read from the scheduled queue, never from published history.
import { Api } from 'telegram';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { cancelNativeManagedPost } from './telegram-managed-post-native-cancellation';
import { TelegramRemoteScheduledPostImportService } from './telegram-remote-scheduled-post-import.service';

const scheduledAt = new Date('2030-01-01T10:00:00Z');
const channel = { username: null, telegramChatId: '-100123' };

it.each(['timeout', 'network'])('retries a scheduled album after %s and imports both images', async (failure) => {
  jest.useFakeTimers();
  try {
    const messages = [1, 2].map((id) => ({
      id,
      media: { className: 'MessageMediaPhoto' },
    }));
    const telegram = {
      invoke: jest.fn().mockResolvedValue({ messages }),
      downloadMedia: jest.fn((message: { id: number }) =>
        message.id === 1
          ? Promise.resolve(Buffer.from('one'))
          : failure === 'timeout' ? new Promise(() => {}) : Promise.reject(new Error('network error')),
      ),
    };
    const mtproto = new TelegramMtprotoClient();
    jest
      .spyOn(mtproto as never, 'createClient')
      .mockResolvedValue(telegram as never);
    jest
      .spyOn(mtproto as never, 'closeClient')
      .mockResolvedValue(undefined as never);
    jest
      .spyOn(mtproto as never, 'resolveStoredChannel')
      .mockResolvedValue({ entity: {}, peer: {} } as never);
    jest.spyOn(mtproto, 'getScheduledHistory').mockResolvedValue(
      messages.map(({ id }) => ({
        id: String(id),
        groupedId: 'album',
        date: scheduledAt.toISOString(),
        text: '',
        html: '',
        hasMedia: true,
        mediaKind: 'MessageMediaPhoto',
      })),
    );
    const create = jest.fn(({ data }: { data: object }) =>
      Promise.resolve({ id: 'post', ...data }),
    );
    const findMany = jest.fn().mockResolvedValue([]);
    const update = jest.fn().mockResolvedValue({ id: 'post' });
    const prisma = {
      telegramManagedPost: {
        create,
        findMany,
        update,
        count: jest.fn().mockResolvedValue(0),
      },
      telegramManagedPostLegacyWithdrawal: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $executeRaw: jest.fn().mockResolvedValue(0),
      $transaction: jest.fn((run: (tx: unknown) => unknown) => run(prisma)),
    };
    const service = new TelegramRemoteScheduledPostImportService(
      prisma as never,
      mtproto,
      { info: jest.fn() } as never,
      { ensurePostGroupSystemColumnsAvailable: jest.fn() } as never,
      {
        accountCredentials: () => ({
          apiId: '1',
          apiHash: 'h',
          session: 'album-retry',
        }),
        mtprotoChannelReference: () => channel,
      } as never,
      { sameImageUrls: () => false } as never,
      {
        ensureTelegramImportedSystemGroup: () => ({ id: 'group' }),
        normalizePostGroupNumbering: jest.fn(),
      } as never,
      {
        persistImmutableImages: (items: { bytes: Buffer }[]) =>
          Promise.resolve({
            urls: items.map(
              (item) => `https://cdn.test/${item.bytes.toString()}`,
            ),
          }),
      } as never,
    );
    const input = {
      workspaceId: 'ws',
      channelId: 'channel',
      channel,
      assignedMemberId: 'member',
      account: { id: 'account' } as never,
    };
    const first = service.syncRemoteScheduledManagedPosts(input);
    await jest.advanceTimersByTimeAsync(120_000);
    await first;
    const imported = (await create.mock.results[0].value) as {
      imageUrls: string[];
    };
    expect(imported.imageUrls).toEqual([]);
    findMany.mockResolvedValueOnce([imported]);
    telegram.downloadMedia.mockImplementation((message) =>
      Promise.resolve(Buffer.from(message.id === 1 ? 'one' : 'two')),
    );
    await service.syncRemoteScheduledManagedPosts(input);
    const calls = update.mock.calls as unknown[][];
    const written = calls[0]?.[0] as { data: { imageUrls: string[] } };
    expect(written.data.imageUrls).toEqual([
      'https://cdn.test/one',
      'https://cdn.test/two',
    ]);
  } finally {
    jest.useRealTimers();
  }
});

it('imports a scheduled photo with its media and cancels exactly that message', async () => {
  const scheduled = {
    id: 41,
    message: 'Photo post',
    date: scheduledAt.getTime() / 1000,
    media: { className: 'MessageMediaPhoto' },
  };
  // Someone else's message waiting in the same queue: it must survive.
  const other = { id: 42, message: 'Not ours', date: scheduled.date };
  const queue = [scheduled, other];
  const telegram = {
    invoke: jest.fn((request: unknown) =>
      Promise.resolve({
        messages:
          request instanceof Api.messages.GetScheduledHistory ||
          request instanceof Api.messages.GetScheduledMessages
            ? [...queue]
            : [],
      }),
    ),
    // Published history holds an unrelated message under the same id.
    getMessages: jest
      .fn()
      .mockResolvedValue([
        { id: 41, media: { className: 'MessageMediaDocument' } },
      ]),
    downloadMedia: jest.fn((message: unknown) =>
      Promise.resolve(Buffer.from(message === scheduled ? 'own' : 'foreign')),
    ),
  };
  const mtproto = new TelegramMtprotoClient();
  jest
    .spyOn(mtproto as never, 'createClient')
    .mockResolvedValue(telegram as never);
  jest
    .spyOn(mtproto as never, 'closeClient')
    .mockResolvedValue(undefined as never);
  jest.spyOn(mtproto as never, 'resolveStoredChannel').mockResolvedValue({
    entity: {},
    peer: {},
    channel: { isCreator: true },
  } as never);
  const deleteScheduledPost = jest
    .spyOn(mtproto, 'deleteScheduledPost')
    .mockImplementation(({ messageIds }) => {
      for (const id of messageIds) {
        const index = queue.findIndex((message) => String(message.id) === id);
        if (index >= 0) queue.splice(index, 1);
      }
      return Promise.resolve(undefined as never);
    });

  const create = jest.fn(({ data }: { data: object }) =>
    Promise.resolve({ id: 'post', ...data }),
  );
  const findMany = jest.fn().mockResolvedValue([]);
  const update = jest.fn().mockResolvedValue({ id: 'post' });
  const prisma = {
    telegramManagedPost: {
      create,
      count: jest.fn().mockResolvedValue(0),
      findMany,
      findFirst: jest.fn().mockResolvedValue(null),
      update,
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    $transaction: jest.fn((run: (tx: unknown) => unknown) => run(prisma)),
    $queryRaw: jest.fn().mockResolvedValue([]),
    $executeRaw: jest.fn().mockResolvedValue(0),
    telegramManagedPostLegacyWithdrawal: {
      findMany: jest.fn().mockResolvedValue([]),
    },
  };
  const access = {
    accountCredentials: () => ({ apiId: '1', apiHash: 'h', session: 's' }),
    mtprotoChannelReference: () => channel,
    connectedAccount: jest.fn().mockResolvedValue({ id: 'account' }),
  };
  const persistImmutableImages = jest.fn((images: { bytes: Buffer }[]) =>
    Promise.resolve({
      urls: images.map(({ bytes }) => `https://cdn.test/${bytes.toString()}`),
    }),
  );
  const service = new TelegramRemoteScheduledPostImportService(
    prisma as never,
    mtproto,
    { info: jest.fn() } as never,
    { ensurePostGroupSystemColumnsAvailable: jest.fn() } as never,
    access as never,
    {
      sameImageUrls: (a: string[], b: string[]) =>
        JSON.stringify(a) === JSON.stringify(b),
    } as never,
    {
      ensureTelegramImportedSystemGroup: () => ({ id: 'group' }),
      normalizePostGroupNumbering: jest.fn(),
    } as never,
    { persistImmutableImages } as never,
  );

  await service.syncRemoteScheduledManagedPosts({
    workspaceId: 'ws',
    channelId: 'channel',
    channel,
    assignedMemberId: 'member',
    account: { id: 'account' } as never,
  });
  const imported = (await create.mock.results[0].value) as {
    imageUrls: string[];
  };
  expect(imported.imageUrls).toEqual(['https://cdn.test/own']);

  // A later unavailable media read must not replace the imported image.
  findMany.mockResolvedValueOnce([imported]);
  const mediaRead = jest
    .spyOn(mtproto, 'downloadChannelMessagesMedia')
    .mockResolvedValue([]);
  await service.syncRemoteScheduledManagedPosts({
    workspaceId: 'ws',
    channelId: 'channel',
    channel,
    assignedMemberId: 'member',
    account: { id: 'account' } as never,
  });
  expect(mediaRead).not.toHaveBeenCalled();
  for (const [write] of update.mock.calls) {
    expect(
      (write as { data?: { imageUrls?: string[] } }).data?.imageUrls ??
        imported.imageUrls,
    ).toEqual(['https://cdn.test/own']);
  }

  await cancelNativeManagedPost(
    {
      prisma: prisma as never,
      mtprotoClient: mtproto,
      access: access as never,
      logger: { warn: jest.fn() } as never,
    },
    'ws',
    {
      mediaItems: [],
      ...imported,
      telegramChannelId: 'channel',
      telegramChannel: channel,
    } as never,
  );

  expect(deleteScheduledPost).toHaveBeenCalledTimes(1);
  expect(queue).toEqual([other]);
});
