import { TelegramChannelsService } from './telegram-channels.service';
import type { TelegramPostMetricsService } from './telegram-post-metrics.service';
import { B2ObjectStorageService } from '../../../common/object-storage/b2-object-storage.service';
import {
  createTelegramChannelsTestHarness,
  type TelegramChannelsTestHarness,
} from './__fixtures__/telegram-channels.test-harness';

describe('TelegramChannelsService syncPostsMetricsForWorkspace', () => {
  const prisma = {
    telegramChannel: {
      findFirst: jest.fn(),
    },
    telegramPost: {
      findMany: jest.fn(),
      update: jest.fn(),
      create: jest.fn(),
    },
    telegramPostMetricSnapshot: { create: jest.fn() },
  };
  const sourceAccessService = {
    recordDataSource: jest.fn(),
  };
  const mtprotoClient = {
    getChannelPostsMetrics: jest.fn(),
    downloadChannelMessagesMedia: jest.fn(),
  };

  let service: TelegramChannelsTestHarness;

  beforeEach(() => {
    jest.clearAllMocks();
    service = createTelegramChannelsTestHarness(
      prisma as never,
      {} as never,
      { clearByPrefix: jest.fn() } as never,
      {} as never,
      mtprotoClient as never,
      sourceAccessService as never,
      {} as never,
    );
    prisma.telegramChannel.findFirst.mockResolvedValue({
      id: 'channel-1',
      username: 'mentor_samorozvytok',
      telegramChatId: '123456',
    });
    mtprotoClient.getChannelPostsMetrics.mockResolvedValue([]);
    mtprotoClient.downloadChannelMessagesMedia.mockResolvedValue([]);
    jest
      .spyOn(service as never, 'getChannelSyncCutoffs' as never)
      .mockResolvedValue({
        postsSyncFrom: new Date('2026-07-24T17:55:00.427Z'),
        inviteLinksSyncFrom: new Date('2026-07-24T17:55:00.427Z'),
      } as never);
    jest
      .spyOn(service as never, 'connectedAccount' as never)
      .mockResolvedValue({ id: 'account-1' } as never);
    jest
      .spyOn(service as never, 'accountCredentials' as never)
      .mockReturnValue({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
      } as never);
    jest
      .spyOn(service as never, 'createAudienceSnapshotSafely' as never)
      .mockResolvedValue(null as never);
  });

  it('loads the latest posts window without filtering by postsSyncFrom', async () => {
    await service.syncPostsMetricsForWorkspace('workspace-1', 'channel-1', {});

    expect(mtprotoClient.getChannelPostsMetrics).toHaveBeenCalledWith(
      expect.objectContaining({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
        postLimit: 50,
      }),
    );
    expect(
      mtprotoClient.getChannelPostsMetrics.mock.calls[0]?.[0]?.postsFrom,
    ).toBeUndefined();
  });

  it('keeps an explicitly requested post window above 100', async () => {
    await service.syncPostsMetricsForWorkspace('workspace-1', 'channel-1', {
      postLimit: 750,
    });

    expect(mtprotoClient.getChannelPostsMetrics).toHaveBeenCalledWith(
      expect.objectContaining({ postLimit: 750 }),
    );
  });

  it('fetches requested post IDs directly instead of synchronizing a history window', async () => {
    await service.syncPostsMetricsForWorkspace('workspace-1', 'channel-1', {
      messageIds: ['8431'],
    });

    expect(mtprotoClient.getChannelPostsMetrics).toHaveBeenCalledWith(
      expect.objectContaining({ messageIds: ['8431'] }),
    );
  });

  it('keeps manual metrics sync available for a channel with auto sync disabled', async () => {
    prisma.telegramChannel.findFirst.mockResolvedValueOnce({
      id: 'channel-1',
      username: 'mentor_samorozvytok',
      telegramChatId: '123456',
      autoSyncEnabled: false,
    });

    await service.syncPostsMetricsForWorkspace('workspace-1', 'channel-1', {});

    expect(mtprotoClient.getChannelPostsMetrics).toHaveBeenCalled();
    expect(prisma.telegramChannel.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'channel-1', workspaceId: 'workspace-1', isActive: true },
      }),
    );
  });

  it('does not write duplicate posts, snapshots, or daily stats for unchanged metrics', async () => {
    jest.restoreAllMocks();
    const postDate = new Date('2026-08-12T10:00:00.000Z');
    const metric = {
      telegramMessageId: '101',
      postDate,
      text: 'same',
      formattedText: 'same',
      hasMedia: false,
      mediaKind: null,
      viewsCount: 10,
      forwardsCount: 1,
      reactionsCount: 2,
      commentsCount: 0,
      reactions: { '👍': 2 },
      rawMessage: { id: 101 },
    };
    prisma.telegramPost.findMany.mockResolvedValueOnce([
      { id: 'post-1', ...metric },
    ]);
    const internals = service as unknown as {
      persistPostMetrics: (
        workspaceId: string,
        channelId: string,
        metrics: unknown[],
      ) => Promise<{
        affectedDays: number;
        changedPosts: number;
        snapshotsCreated: number;
      }>;
      recalculateDailyStatsFromPosts: jest.Mock;
    };
    internals.recalculateDailyStatsFromPosts = jest.fn();

    const result = await internals.persistPostMetrics(
      'workspace-1',
      'channel-1',
      [metric],
    );

    expect(result).toEqual({
      affectedDays: 0,
      changedPosts: 0,
      imageUrlsUpdated: 0,
      imageUrlsFailed: 0,
      snapshotsCreated: 0,
    });
    expect(prisma.telegramPost.update).not.toHaveBeenCalled();
    expect(prisma.telegramPost.create).not.toHaveBeenCalled();
    expect(prisma.telegramPostMetricSnapshot.create).not.toHaveBeenCalled();
    expect(internals.recalculateDailyStatsFromPosts).not.toHaveBeenCalled();
  });

  it('does not append data-source rows or an audience snapshot for an unchanged poll', async () => {
    await service.syncPostsMetricsForWorkspace('workspace-1', 'channel-1', {});

    expect(sourceAccessService.recordDataSource).not.toHaveBeenCalled();
    expect((service as any).createAudienceSnapshotSafely).toHaveBeenCalledTimes(
      0,
    );
  });

  it('downloads a new photo in one batch and persists its permanent URL', async () => {
    const postDate = new Date('2026-08-12T10:00:00.000Z');
    const metric = {
      telegramMessageId: '102',
      postDate,
      text: 'photo',
      formattedText: 'photo',
      hasMedia: true,
      mediaKind: 'MessageMediaPhoto',
      viewsCount: 10,
      forwardsCount: 1,
      reactionsCount: 2,
      commentsCount: 0,
      reactions: [],
      rawMessage: { id: 102 },
    };
    prisma.telegramPost.findMany.mockResolvedValueOnce([]);
    prisma.telegramPost.create.mockResolvedValueOnce({ id: 'post-102' });
    mtprotoClient.downloadChannelMessagesMedia.mockResolvedValueOnce([
      {
        messageId: '102',
        buffer: Buffer.from('photo'),
        mimeType: 'image/jpeg',
      },
    ]);
    service['objectStorage'] = {
      persistImmutableMedia: jest.fn().mockResolvedValue({
        urls: ['https://cdn.test/photo.jpg'],
        uploaded: 1,
        reused: 0,
      }),
    };
    service['recalculateDailyStatsFromPosts'] = jest.fn();

    await service.persistPostMetrics(
      'workspace-1',
      'channel-1',
      [metric],
      undefined,
      undefined,
      {
        credentials: { apiId: '1', apiHash: 'hash', session: 'session' },
        channel: { username: 'channel', telegramChatId: null },
      },
    );

    expect(mtprotoClient.downloadChannelMessagesMedia).toHaveBeenCalledTimes(1);
    expect(prisma.telegramPost.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          imageUrls: ['https://cdn.test/photo.jpg'],
        }),
      }),
    );
  });

  it('saves post metrics when the media storage deadline expires', async () => {
    jest.useFakeTimers();
    let lateResponse!: (response: Response) => void;
    const fetchMock = jest.spyOn(global, 'fetch').mockImplementation(
      (_input, init) =>
        new Promise((resolve, reject) => {
          lateResponse = resolve;
          init?.signal?.addEventListener('abort', () =>
            reject(new Error('aborted')),
          );
        }),
    );
    try {
      prisma.telegramPost.findMany.mockResolvedValueOnce([]);
      prisma.telegramPost.create.mockResolvedValueOnce({ id: 'post-timeout' });
      mtprotoClient.downloadChannelMessagesMedia.mockResolvedValueOnce([
        {
          messageId: '102',
          buffer: Buffer.from('photo'),
          mimeType: 'image/jpeg',
        },
      ]);
      service['objectStorage'] = new B2ObjectStorageService({
        get: (name: string) =>
          ({
            B2_KEY_ID: 'key',
            B2_APP_KEY: 'secret',
            B2_BUCKET_NAME: 'bucket',
          })[name],
      } as never);
      service['recalculateDailyStatsFromPosts'] = jest.fn();
      const save =
        service.persistPostMetrics as TelegramPostMetricsService['persistPostMetrics'];
      const saving = save.call(
        service,
        'workspace-1',
        'channel-1',
        [
          {
            telegramMessageId: '102',
            postDate: new Date('2026-08-12T10:00:00Z'),
            hasMedia: true,
            viewsCount: 10,
            reactions: [],
            rawMessage: {},
          },
        ],
        undefined,
        undefined,
        {
          credentials: { apiId: '1', apiHash: 'hash', session: 'session' },
          channel: { username: 'channel', telegramChatId: null },
        },
      ) as Promise<unknown>;
      await jest.advanceTimersByTimeAsync(30_000);
      await saving;
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const calls = prisma.telegramPost.create.mock.calls as unknown[][];
      const created = calls[0]?.[0];
      const data = (
        created as { data: { viewsCount: number; imageUrls: string[] } }
      ).data;
      expect(data.viewsCount).toBe(10);
      expect(data.imageUrls).toEqual([]);
      lateResponse({ ok: true } as Response);
      await jest.advanceTimersByTimeAsync(1_000);
      expect(prisma.telegramPost.create).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      fetchMock.mockRestore();
      jest.useRealTimers();
    }
  });

  it('updates only imageUrls without creating a metric snapshot', async () => {
    const postDate = new Date('2026-08-12T10:00:00.000Z');
    const metric = {
      telegramMessageId: '103',
      postDate,
      text: 'photo',
      formattedText: 'photo',
      hasMedia: true,
      mediaKind: 'MessageMediaPhoto',
      viewsCount: 10,
      forwardsCount: 1,
      reactionsCount: 2,
      commentsCount: 0,
      reactions: [],
      rawMessage: { id: 103 },
    };
    prisma.telegramPost.findMany.mockResolvedValueOnce([
      { id: 'post-103', imageUrls: [], ...metric },
    ]);
    mtprotoClient.downloadChannelMessagesMedia.mockResolvedValueOnce([
      {
        messageId: '103',
        buffer: Buffer.from('photo'),
        mimeType: 'image/jpeg',
      },
    ]);
    service['objectStorage'] = {
      persistImmutableMedia: jest.fn().mockResolvedValue({
        urls: ['https://cdn.test/photo.jpg'],
        uploaded: 1,
        reused: 0,
      }),
    };
    service['recalculateDailyStatsFromPosts'] = jest.fn();

    const result = await service.persistPostMetrics(
      'workspace-1',
      'channel-1',
      [metric],
      undefined,
      undefined,
      {
        credentials: { apiId: '1', apiHash: 'hash', session: 'session' },
        channel: { username: 'channel', telegramChatId: null },
      },
    );

    expect(result).toEqual({
      affectedDays: 0,
      changedPosts: 0,
      imageUrlsUpdated: 1,
      imageUrlsFailed: 0,
      snapshotsCreated: 0,
    });
    expect(prisma.telegramPostMetricSnapshot.create).not.toHaveBeenCalled();
    expect(service['recalculateDailyStatsFromPosts']).not.toHaveBeenCalled();
  });

  it('does not download or store media when a permanent URL already exists', async () => {
    const metric = {
      telegramMessageId: '104',
      postDate: new Date('2026-08-12T10:00:00.000Z'),
      text: 'photo',
      formattedText: 'photo',
      hasMedia: true,
      mediaKind: 'MessageMediaPhoto',
      viewsCount: 11,
      forwardsCount: 1,
      reactionsCount: 2,
      commentsCount: 0,
      reactions: [],
      rawMessage: { id: 104 },
    };
    prisma.telegramPost.findMany.mockResolvedValueOnce([
      {
        id: 'post-104',
        ...metric,
        viewsCount: 10,
        imageUrls: ['https://cdn.test/already.jpg'],
      },
    ]);
    const storage = { persistImmutableMedia: jest.fn() };
    service['objectStorage'] = storage;
    service['recalculateDailyStatsFromPosts'] = jest.fn();
    prisma.telegramPost.update.mockResolvedValueOnce({ id: 'post-104' });

    await service.persistPostMetrics(
      'workspace-1',
      'channel-1',
      [metric],
      undefined,
      undefined,
      {
        credentials: { apiId: '1', apiHash: 'hash', session: 'session' },
        channel: { username: 'channel', telegramChatId: null },
      },
    );

    expect(mtprotoClient.downloadChannelMessagesMedia).not.toHaveBeenCalled();
    expect(storage.persistImmutableMedia).not.toHaveBeenCalled();
    expect(prisma.telegramPost.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          imageUrls: ['https://cdn.test/already.jpg'],
        }),
      }),
    );
  });

  it('downloads document media such as Telegram videos and GIFs', async () => {
    const metric = {
      telegramMessageId: '105',
      postDate: new Date('2026-08-12T10:00:00.000Z'),
      text: 'video',
      formattedText: 'video',
      hasMedia: true,
      mediaKind: 'MessageMediaDocument',
      viewsCount: 1,
      forwardsCount: 0,
      reactionsCount: 0,
      commentsCount: 0,
      reactions: [],
      rawMessage: { id: 105 },
    };
    prisma.telegramPost.findMany.mockResolvedValueOnce([]);
    prisma.telegramPost.create.mockResolvedValueOnce({ id: 'post-105' });
    mtprotoClient.downloadChannelMessagesMedia.mockResolvedValueOnce([
      {
        messageId: '105',
        buffer: Buffer.from('video'),
        mimeType: 'video/mp4',
      },
    ]);
    service['objectStorage'] = {
      persistImmutableMedia: jest.fn().mockResolvedValue({
        urls: ['https://cdn.test/video.mp4'],
        uploaded: 1,
        reused: 0,
      }),
    };
    service['recalculateDailyStatsFromPosts'] = jest.fn();

    await service.persistPostMetrics(
      'workspace-1',
      'channel-1',
      [metric],
      undefined,
      undefined,
      {
        credentials: { apiId: '1', apiHash: 'hash', session: 'session' },
        channel: { username: 'channel', telegramChatId: null },
      },
    );

    expect(mtprotoClient.downloadChannelMessagesMedia).toHaveBeenCalledWith(
      expect.objectContaining({ messageIds: ['105'] }),
    );
    expect(prisma.telegramPost.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          imageUrls: ['https://cdn.test/video.mp4'],
        }),
      }),
    );
  });

  it('downloads more than 100 media posts in bounded Telegram batches', async () => {
    const metrics = Array.from({ length: 101 }, (_, index) => ({
      telegramMessageId: String(index + 1),
      postDate: new Date('2026-08-12T10:00:00.000Z'),
      text: `post ${index + 1}`,
      formattedText: `post ${index + 1}`,
      hasMedia: true,
      mediaKind: 'MessageMediaPhoto',
      viewsCount: 1,
      forwardsCount: 0,
      reactionsCount: 0,
      commentsCount: 0,
      reactions: [],
      rawMessage: { id: index + 1 },
    }));
    prisma.telegramPost.findMany.mockResolvedValueOnce([]);
    prisma.telegramPost.create.mockImplementation(async ({ data }) => ({
      id: `post-${data.telegramMessageId}`,
    }));
    mtprotoClient.downloadChannelMessagesMedia.mockImplementation(
      async ({ messageIds }) =>
        messageIds.map((messageId: string) => ({
          messageId,
          buffer: Buffer.from(messageId),
          mimeType: 'image/jpeg',
        })),
    );
    service['objectStorage'] = {
      persistImmutableMedia: jest.fn().mockImplementation(async (items) => ({
        urls: items.map(
          (_item: unknown, index: number) => `https://cdn.test/${index}.jpg`,
        ),
        uploaded: items.length,
        reused: 0,
      })),
    };
    service['recalculateDailyStatsFromPosts'] = jest.fn();

    await service.persistPostMetrics(
      'workspace-1',
      'channel-1',
      metrics,
      undefined,
      undefined,
      {
        credentials: { apiId: '1', apiHash: 'hash', session: 'session' },
        channel: { username: 'channel', telegramChatId: null },
      },
    );

    expect(
      mtprotoClient.downloadChannelMessagesMedia.mock.calls.map(
        ([request]) => request.messageIds.length,
      ),
    ).toEqual([50, 50, 1]);
  });
});
