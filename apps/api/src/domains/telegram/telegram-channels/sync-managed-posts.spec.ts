/* eslint-disable @typescript-eslint/no-unsafe-assignment -- Jest asymmetric matchers are intentionally untyped */
import {
  TelegramManagedPostRemoteStatus,
  TelegramManagedPostStatus,
} from '@prisma/client';
import { TelegramChannelsService } from './telegram-channels.service';
import { ChannelReadObservation } from './telegram-channel-read-observation';
import {
  createTelegramChannelsTestHarness,
  type TelegramChannelsTestHarness,
} from './__fixtures__/telegram-channels.test-harness';

describe('TelegramChannelsService syncManagedPosts', () => {
  afterEach(() => jest.restoreAllMocks());
  const setup = (
    post: Record<string, unknown>,
    remote?: {
      published?: Array<Record<string, unknown>>;
      scheduled?: Array<Record<string, unknown>>;
      recentPublished?: Array<Record<string, unknown>>;
      scheduledHistory?: Array<Record<string, unknown>>;
    },
    channel?: {
      id?: string;
      username?: string | null;
      telegramChatId?: string | null;
    },
  ) => {
    post = {
      workspaceId: 'workspace',
      telegramChannelId: 'channel',
      updatedAt: new Date('2026-07-01T00:00:00Z'),
      ...post,
    };
    const update = jest.fn().mockImplementation(async ({ where, data }) => ({
      ...post,
      id: where.id ?? post.id,
      ...data,
      text: data.text ?? post.text ?? null,
      imageUrls: data.imageUrls ?? post.imageUrls ?? [],
      telegramMessageIds:
        data.telegramMessageIds ?? post.telegramMessageIds ?? [],
      telegramScheduledMessageIds:
        data.telegramScheduledMessageIds ??
        post.telegramScheduledMessageIds ??
        [],
      telegramMessageUrls:
        data.telegramMessageUrls ?? post.telegramMessageUrls ?? [],
      scheduledAt: data.scheduledAt ?? post.scheduledAt ?? null,
      publishedAt:
        data.publishedAt === undefined
          ? (post.publishedAt ?? null)
          : data.publishedAt,
      remoteImportKey:
        data.remoteImportKey === undefined
          ? (post.remoteImportKey ?? null)
          : data.remoteImportKey,
      origin: data.origin ?? post.origin ?? 'SYSTEM',
      assignedMemberId:
        data.assignedMemberId ?? post.assignedMemberId ?? 'member-1',
      lastError: data.lastError ?? null,
      updatedAt: new Date(),
    }));
    const create = jest.fn().mockImplementation(async ({ data }) => ({
      id: 'imported',
      title: data.title,
      text: data.text ?? null,
      imageUrls: data.imageUrls ?? [],
      origin: data.origin,
      remoteImportKey: data.remoteImportKey ?? null,
      status: data.status,
      telegramRemoteStatus: data.telegramRemoteStatus,
      scheduledAt: data.scheduledAt ?? null,
      publishedAt: null,
      telegramMessageIds: data.telegramMessageIds ?? [],
      telegramScheduledMessageIds: data.telegramScheduledMessageIds ?? [],
      telegramMessageUrls: [],
      sourceType: data.sourceType ?? null,
      sourceId: data.sourceId ?? null,
      publishMode: null,
      lastError: null,
      assignedMemberId: data.assignedMemberId,
      icon: null,
      groupId: null,
      groupPosition: null,
      sidebarPosition: null,
      workspaceId: data.workspaceId,
      telegramChannelId: data.telegramChannelId,
      createdAt: new Date(),
      updatedAt: new Date(),
    }));
    const createRevision = jest.fn().mockResolvedValue({});
    const deleteOldRevisions = jest.fn().mockResolvedValue({ count: 0 });
    const findMany = jest
      .fn()
      .mockImplementation(
        async (args?: { where?: Record<string, unknown> }) => {
          const where = args?.where ?? {};
          if (
            where.status === TelegramManagedPostStatus.PUBLISHED &&
            where.telegramRemoteStatus ===
              TelegramManagedPostRemoteStatus.PUBLISHED
          ) {
            return [];
          }
          return [post];
        },
      );
    const prisma = {
      telegramManagedPost: {
        findMany,
        findFirst: jest.fn().mockResolvedValue(null),
        update,
        updateMany: jest.fn().mockImplementation(async (args) => {
          await update(args);
          return { count: 1 };
        }),
        create,
        count: jest.fn().mockResolvedValue(0),
      },
      telegramChannel: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'channel',
          workspaceId: 'workspace',
          assignedMemberId: 'member-1',
          username: channel?.username ?? 'example',
          telegramChatId: channel?.telegramChatId ?? null,
        }),
      },
      workspaceMember: {
        findFirst: jest.fn().mockResolvedValue({ id: 'member-1' }),
      },
      postGroup: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'group-imported',
          workspaceId: 'workspace',
          telegramChannelId: 'channel',
          title: 'Created in Telegram',
          isSystem: true,
          systemKey: 'TELEGRAM_IMPORTED',
          createdByMemberId: 'member-1',
        }),
        create: jest.fn(),
        update: jest.fn(),
      },
      telegramManagedPostRevision: {
        create: createRevision,
        deleteMany: deleteOldRevisions,
      },
      $queryRaw: jest
        .fn()
        .mockImplementation(async (query) =>
          query?.sql?.includes('WITH requested')
            ? []
            : [{ exists: '"TelegramManagedPostRevision"' }],
        ),
      $executeRaw: jest.fn().mockResolvedValue(0),
      $transaction: jest
        .fn()
        .mockImplementation(async (callback) => callback(prisma)),
    };
    jest.spyOn(ChannelReadObservation, 'begin').mockResolvedValue({
      run: (action: (tx: typeof prisma) => Promise<unknown>) => action(prisma),
      beforeRemote: async () => undefined,
      remoteOptions: () => ({}),
      assertLive: async () => undefined,
      rethrowRateLimit: () => undefined,
    } as unknown as ChannelReadObservation);
    const mtprotoClient = {
      getManagedPostMessages: jest.fn().mockResolvedValue({
        published: remote?.published ?? [],
        scheduled: remote?.scheduled ?? [],
        recentPublished: remote?.recentPublished ?? [],
      }),
      getScheduledHistory: jest
        .fn()
        .mockResolvedValue(remote?.scheduledHistory ?? []),
      downloadChannelMessagesMedia: jest.fn().mockResolvedValue([]),
    };
    const service = createTelegramChannelsTestHarness(
      prisma as never,
      {} as never,
      { clearByPrefix: jest.fn() } as never,
      {} as never,
      mtprotoClient as never,
      {} as never,
      {} as never,
    );
    service['workspace'] = jest.fn().mockResolvedValue('workspace');
    service['postGroupSystemColumnsAvailable'] = true;
    service['findOne'] = jest.fn().mockResolvedValue({
      id: channel?.id ?? 'channel',
      username: channel?.username ?? 'example',
      telegramChatId: channel?.telegramChatId ?? null,
    });
    service['connectedAccount'] = jest.fn().mockResolvedValue({});
    service['accountCredentials'] = jest.fn().mockReturnValue({
      apiId: '1',
      apiHash: 'hash',
      session: 'session',
    });
    return { service, update, create, createRevision, prisma };
  };

  it('keeps a missing scheduled post pending instead of clock-promoting or drafting it', async () => {
    const { service, update, createRevision } = setup({
      id: 'scheduled',
      title: 'Scheduled',
      status: TelegramManagedPostStatus.SCHEDULED,
      text: 'Scheduled',
      imageUrls: [],
      scheduledAt: new Date(),
      publishedAt: null,
      telegramScheduledMessageIds: ['10'],
      telegramMessageIds: [],
      telegramMessageUrls: [],
    });
    const result = await service.syncManagedPosts('user', 'channel');
    expect(result.movedToDraft).toBe(0);
    expect(result.missing).toBe(1);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: TelegramManagedPostStatus.SCHEDULED,
          telegramRemoteStatus: TelegramManagedPostRemoteStatus.MISSING,
          telegramScheduledMessageIds: ['10'],
          telegramMessageIds: [],
        }),
      }),
    );
    expect(createRevision).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          telegramManagedPostId: 'scheduled',
          reason: 'before_sync_missing',
        }),
      }),
    );
  });

  it.each(['SCHEDULED', 'PUBLISHED'] as const)(
    'leaves a concurrently changed %s post and its revisions untouched',
    async (status) => {
      const updatedAt = new Date('2026-07-02T00:00:00Z');
      const { service, prisma, update, createRevision } = setup({
        id: 'changed-post',
        title: 'Concurrent publication',
        status,
        text: 'Original text',
        telegramMessageIds: ['10'],
        telegramScheduledMessageIds: [],
        telegramMessageUrls: [],
        updatedAt,
      });
      prisma.telegramManagedPost.updateMany.mockResolvedValueOnce({ count: 0 });
      const result = await service.syncManagedPosts('user', 'channel');
      expect(prisma.telegramManagedPost.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: 'changed-post',
            workspaceId: 'workspace',
            telegramChannelId: 'channel',
            updatedAt,
            status: { equals: status, not: 'PUBLISHING' },
            nativeScheduleLineageRequired: false,
            deliveryClaimOwner: null,
            sendOperations: { none: { status: { not: 'ACKED' } } },
          }),
        }),
      );
      expect(result).toMatchObject({ updated: 0, missing: 0, broken: 0 });
      expect(createRevision).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
    },
  );

  it('keeps a missing published post published but marks its link broken', async () => {
    const { service, update } = setup({
      id: 'published',
      title: 'Published',
      status: TelegramManagedPostStatus.PUBLISHED,
      text: 'Published',
      imageUrls: [],
      scheduledAt: null,
      publishedAt: new Date(),
      telegramMessageIds: ['20'],
      telegramMessageUrls: ['https://t.me/example/20'],
    });
    const result = await service.syncManagedPosts('user', 'channel');
    expect(result.broken).toBe(1);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          telegramRemoteStatus: TelegramManagedPostRemoteStatus.BROKEN,
        }),
      }),
    );
  });

  it('does not overwrite local text or images during sync', async () => {
    const { service, update } = setup(
      {
        id: 'published',
        title: 'Dealz',
        status: TelegramManagedPostStatus.PUBLISHED,
        text: 'Local managed text',
        imageUrls: ['https://example.com/local-image.png'],
        publishMode: 'IMAGE_WITH_CAPTION',
        scheduledAt: null,
        publishedAt: new Date('2026-07-13T10:00:00Z'),
        telegramMessageIds: ['42'],
        telegramMessageUrls: ['https://t.me/example/42'],
      },
      {
        published: [
          {
            id: '42',
            html: '<b>Remote replacement text</b>',
            date: '2026-07-13T10:00:00.000Z',
            hasMedia: false,
          },
        ],
      },
    );

    await service.syncManagedPosts('user', 'channel');

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({
          text: expect.anything(),
        }),
      }),
    );
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({
          imageUrls: expect.anything(),
        }),
      }),
    );
  });

  it('keeps a published post healthy when remote text matches but the internal title is unrelated', async () => {
    const { service, update } = setup(
      {
        id: 'published',
        title: 'Pr 2',
        status: TelegramManagedPostStatus.PUBLISHED,
        text: 'Real Telegram body text',
        imageUrls: [],
        publishMode: 'TEXT_ONLY',
        scheduledAt: null,
        publishedAt: new Date('2026-07-13T10:00:00Z'),
        telegramMessageIds: ['77'],
        telegramMessageUrls: ['https://t.me/c/123456/77'],
      },
      {
        published: [
          {
            id: '77',
            text: 'Real Telegram body text',
            html: 'Real Telegram body text',
            date: '2026-07-13T10:00:00.000Z',
            hasMedia: false,
          },
        ],
        recentPublished: [
          {
            id: '77',
            text: 'Real Telegram body text',
            html: 'Real Telegram body text',
            date: '2026-07-13T10:00:00.000Z',
            hasMedia: false,
          },
        ],
      },
    );

    const result = await service.syncManagedPosts('user', 'channel');

    expect(result.broken).toBe(0);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          telegramRemoteStatus: TelegramManagedPostRemoteStatus.PUBLISHED,
          lastError: null,
        }),
      }),
    );
  });

  it('keeps a published code-block post healthy when visible Telegram text matches even if remote html shape differs', async () => {
    const localText = '```\ncode block\ncode blockёcode block\ncode block\n```';
    const visibleText = 'code block\ncode blockёcode block\ncode block';
    const { service, update } = setup(
      {
        id: 'published',
        title: 'цывуак',
        status: TelegramManagedPostStatus.PUBLISHED,
        text: localText,
        imageUrls: [],
        publishMode: 'TEXT_ONLY',
        scheduledAt: null,
        publishedAt: new Date('2026-07-12T15:04:00Z'),
        telegramMessageIds: ['29'],
        telegramMessageUrls: ['https://t.me/c/3976683330/29'],
      },
      {
        published: [
          {
            id: '29',
            text: visibleText,
            html: '<pre language=\"copy\">code block\ncode blockёcode block\ncode block</pre>',
            date: '2026-07-12T15:04:00.000Z',
            hasMedia: false,
          },
        ],
        recentPublished: [
          {
            id: '29',
            text: visibleText,
            html: '<pre language=\"copy\">code block\ncode blockёcode block\ncode block</pre>',
            date: '2026-07-12T15:04:00.000Z',
            hasMedia: false,
          },
        ],
      },
    );

    const result = await service.syncManagedPosts('user', 'channel');

    expect(result.broken).toBe(0);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          telegramRemoteStatus: TelegramManagedPostRemoteStatus.PUBLISHED,
          lastError: null,
        }),
      }),
    );
  });

  it('imports Telegram scheduled posts even if their ids overlap with published local posts', async () => {
    const { service, create, update } = setup(
      {
        id: 'published',
        title: 'Published',
        origin: 'SYSTEM',
        remoteImportKey: null,
        status: TelegramManagedPostStatus.PUBLISHED,
        telegramRemoteStatus: TelegramManagedPostRemoteStatus.PUBLISHED,
        text: 'Published body',
        imageUrls: [],
        scheduledAt: null,
        publishedAt: new Date('2026-07-12T15:04:00Z'),
        telegramMessageIds: ['29'],
        telegramMessageUrls: ['https://t.me/c/3976683330/29'],
      },
      {
        scheduledHistory: [
          {
            id: '29',
            text: 'Scheduled from Telegram',
            html: 'Scheduled from Telegram',
            date: '2026-07-27T12:09:00.000Z',
            hasMedia: false,
            mediaKind: null,
            groupedId: null,
          },
        ],
      },
    );

    const result = await service.syncManagedPosts('user', 'channel');

    expect(result.importedScheduled).toBe(1);
    expect(result.missing).toBe(0);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          origin: 'TELEGRAM',
          status: TelegramManagedPostStatus.SCHEDULED,
          telegramScheduledMessageIds: ['29'],
          telegramMessageIds: [],
          title: 'Scheduled from Telegram',
        }),
      }),
    );
    expect(update).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: TelegramManagedPostStatus.FAILED,
          telegramRemoteStatus: TelegramManagedPostRemoteStatus.MISSING,
        }),
      }),
    );
  });

  it('imports image previews for scheduled Telegram posts with media', async () => {
    const { service, create } = setup(
      {
        id: 'published',
        title: 'Published',
        origin: 'SYSTEM',
        remoteImportKey: null,
        status: TelegramManagedPostStatus.PUBLISHED,
        telegramRemoteStatus: TelegramManagedPostRemoteStatus.PUBLISHED,
        text: 'Published body',
        imageUrls: [],
        scheduledAt: null,
        publishedAt: new Date('2026-07-12T15:04:00Z'),
        telegramMessageIds: ['29'],
        telegramMessageUrls: ['https://t.me/c/3976683330/29'],
      },
      {
        scheduledHistory: [
          {
            id: '41',
            text: 'Scheduled with image',
            html: 'Scheduled with image',
            date: '2026-07-27T12:09:00.000Z',
            hasMedia: true,
            mediaKind: 'MessageMediaPhoto',
            groupedId: null,
          },
        ],
      },
    );
    service['mtprotoClient'].downloadChannelMessagesMedia = jest
      .fn()
      .mockResolvedValue([
        {
          messageId: '41',
          buffer: Buffer.from('image-bytes'),
          mimeType: 'image/jpeg',
        },
      ]);
    service['objectStorage'] = {
      persistImmutableImages: jest.fn().mockResolvedValue({
        urls: ['https://cdn.test/image.jpg'],
        uploaded: 1,
        reused: 0,
      }),
    };

    const result = await service.syncManagedPosts('user', 'channel');

    expect(result.importedScheduled).toBe(1);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          imageUrls: ['https://cdn.test/image.jpg'],
        }),
      }),
    );
  });

  it('revives previously imported Telegram scheduled posts when they still exist remotely', async () => {
    const { service, update, create } = setup(
      {
        id: 'imported-scheduled',
        title: 'Old title',
        origin: 'TELEGRAM',
        remoteImportKey: 'message:3',
        status: TelegramManagedPostStatus.FAILED,
        telegramRemoteStatus: TelegramManagedPostRemoteStatus.MISSING,
        text: 'Old text',
        imageUrls: [],
        scheduledAt: new Date('2026-07-26T10:09:00.000Z'),
        publishedAt: null,
        telegramMessageIds: ['3'],
        telegramMessageUrls: [],
        lastError: null,
        assignedMemberId: 'member-1',
      },
      {
        scheduledHistory: [
          {
            id: '3',
            text: 'цвуакпецуак',
            html: 'цвуакпецуак',
            date: '2026-07-26T10:09:00.000Z',
            hasMedia: false,
            mediaKind: null,
            groupedId: null,
          },
        ],
      },
    );

    const result = await service.syncManagedPosts('user', 'channel');

    expect(result.importedScheduled).toBe(0);
    expect(result.missing).toBe(0);
    expect(create).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'imported-scheduled' }),
        data: expect.objectContaining({
          title: 'цвуакпецуак',
          status: TelegramManagedPostStatus.SCHEDULED,
          telegramRemoteStatus: TelegramManagedPostRemoteStatus.SCHEDULED,
          telegramScheduledMessageIds: ['3'],
          telegramMessageIds: [],
          lastError: null,
        }),
      }),
    );
  });

  it('publishes imported Telegram posts when the published message gets a new Telegram id', async () => {
    const { service, update } = setup(
      {
        id: 'imported-failed',
        title: 'Не плутай зайнятість із продуктивністю',
        origin: 'TELEGRAM',
        remoteImportKey: 'message:2742',
        status: TelegramManagedPostStatus.FAILED,
        telegramRemoteStatus: TelegramManagedPostRemoteStatus.MISSING,
        text: 'Не плутай зайнятість із продуктивністю',
        imageUrls: [],
        scheduledAt: new Date('2026-07-27T12:09:00.000Z'),
        publishedAt: null,
        telegramMessageIds: ['2742'],
        telegramMessageUrls: [],
        lastError: null,
        assignedMemberId: 'member-1',
      },
      {
        recentPublished: [
          {
            id: '3001',
            text: 'Не плутай зайнятість із продуктивністю',
            html: 'Не плутай зайнятість із продуктивністю',
            date: '2026-07-27T12:10:00.000Z',
            hasMedia: false,
          },
        ],
      },
      {
        username: 'mentor_samorozvytok',
        telegramChatId: '-1001590085922',
      },
    );

    const result = await service.syncManagedPosts('user', 'channel');

    expect(result.updated).toBeGreaterThan(0);
    expect(result.missing).toBe(0);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'imported-failed' }),
        data: expect.objectContaining({
          status: TelegramManagedPostStatus.PUBLISHED,
          telegramRemoteStatus: TelegramManagedPostRemoteStatus.PUBLISHED,
          telegramMessageIds: ['3001'],
          telegramMessageUrls: ['https://t.me/c/1590085922/3001'],
          lastError: null,
        }),
      }),
    );
  });

  it('uses local managed posts when loading the calendar', async () => {
    const create = jest.fn().mockImplementation(async ({ data }) => ({
      id: 'imported-calendar',
      title: data.title,
      text: data.text ?? null,
      imageUrls: data.imageUrls ?? [],
      origin: data.origin,
      remoteImportKey: data.remoteImportKey ?? null,
      status: data.status,
      telegramRemoteStatus: data.telegramRemoteStatus,
      scheduledAt: data.scheduledAt ?? null,
      publishedAt: null,
      telegramMessageIds: data.telegramMessageIds ?? [],
      telegramMessageUrls: [],
      sourceType: data.sourceType ?? null,
      sourceId: data.sourceId ?? null,
      publishMode: null,
      lastError: null,
      assignedMemberId: data.assignedMemberId,
      icon: null,
      groupId: null,
      groupPosition: null,
      sidebarPosition: null,
      workspaceId: data.workspaceId,
      telegramChannelId: data.telegramChannelId,
      createdAt: new Date(),
      updatedAt: new Date(),
    }));
    const prisma = {
      telegramManagedPost: {
        findMany: jest.fn().mockResolvedValueOnce([
          {
            id: 'imported-calendar',
            telegramChannelId: 'channel',
            title: 'цвуакпецуак',
            text: 'цвуакпецуак',
            status: TelegramManagedPostStatus.SCHEDULED,
            scheduledAt: new Date('2026-07-26T10:09:00.000Z'),
            publishedAt: null,
            origin: 'TELEGRAM',
            telegramRemoteStatus: TelegramManagedPostRemoteStatus.SCHEDULED,
            telegramMessageIds: ['3'],
            telegramMessageUrls: [],
            imageUrls: [],
            group: null,
            assignedMember: {
              id: 'member-1',
              workspaceId: 'workspace',
              user: { name: 'Matthew', email: 'm@example.com' },
              avatarIcon: null,
              role: 'MEMBER',
            },
          },
        ]),
        create,
        count: jest.fn().mockResolvedValue(1),
        findFirst: jest.fn().mockResolvedValue({
          scheduledAt: new Date('2026-07-26T10:09:00.000Z'),
        }),
      },
      telegramChannel: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ assignedMemberId: 'member-1' }),
      },
      workspaceMember: {
        findFirst: jest.fn().mockResolvedValue({ id: 'member-1' }),
      },
      postGroup: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'group-imported',
          workspaceId: 'workspace',
          telegramChannelId: 'channel',
          title: 'Created in Telegram',
          isSystem: true,
          systemKey: 'TELEGRAM_IMPORTED',
          createdByMemberId: 'member-1',
        }),
        create: jest.fn(),
        update: jest.fn(),
      },
      $executeRawUnsafe: jest.fn().mockResolvedValue(undefined),
    };
    const service = createTelegramChannelsTestHarness(
      prisma as never,
      {} as never,
      {
        clearByPrefix: jest.fn(),
        getOrSet: jest.fn(async (_key, _ttlMs, load) => load()),
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    service['workspace'] = jest.fn().mockResolvedValue('workspace');
    service['findOne'] = jest.fn().mockResolvedValue({
      id: 'channel',
      username: 'example',
      telegramChatId: null,
    });
    service.reconcileDueManagedPosts = jest.fn().mockResolvedValue({});

    const result = await service.managedPostsCalendar('user', 'channel', {
      from: '2026-07-01T00:00:00.000Z',
      to: '2026-07-31T23:59:59.999Z',
    });

    expect(service.reconcileDueManagedPosts).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toEqual(
      expect.objectContaining({
        id: 'imported-calendar',
        origin: 'TELEGRAM',
        status: 'SCHEDULED',
        title: 'цвуакпецуак',
      }),
    );
  });

  it('does not include published posts dated in the future when building the calendar', async () => {
    const prisma = {
      telegramManagedPost: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'scheduled-real',
            telegramChannelId: 'channel',
            title: 'Scheduled real',
            text: 'Scheduled real',
            status: TelegramManagedPostStatus.SCHEDULED,
            scheduledAt: new Date('2026-07-28T17:15:00.000Z'),
            publishedAt: null,
            origin: 'SYSTEM',
            telegramRemoteStatus: TelegramManagedPostRemoteStatus.SCHEDULED,
            telegramMessageIds: ['46'],
            telegramMessageUrls: [],
            imageUrls: [],
            group: null,
            assignedMember: {
              id: 'member-1',
              workspaceId: 'workspace',
              user: { name: 'Matthew', email: 'm@example.com' },
              avatarIcon: null,
              role: 'MEMBER',
            },
          },
        ]),
        count: jest.fn().mockResolvedValue(1),
        findFirst: jest.fn().mockResolvedValue({
          scheduledAt: new Date('2026-07-28T17:15:00.000Z'),
        }),
      },
      telegramChannel: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ assignedMemberId: 'member-1' }),
      },
    };
    const service = createTelegramChannelsTestHarness(
      prisma as never,
      {} as never,
      {
        clearByPrefix: jest.fn(),
        getOrSet: jest.fn(async (_key, _ttlMs, load) => load()),
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    service['workspace'] = jest.fn().mockResolvedValue('workspace');
    service['findOne'] = jest.fn().mockResolvedValue({
      id: 'channel',
      username: 'example',
      telegramChatId: null,
    });
    service['connectedAccount'] = jest
      .fn()
      .mockRejectedValue(new Error('No connected account'));
    service.reconcileDueManagedPosts = jest.fn().mockResolvedValue({});

    const result = await service.managedPostsCalendar('user', 'channel', {
      from: '2026-07-01T00:00:00.000Z',
      to: '2026-07-31T23:59:59.999Z',
    });

    expect(prisma.telegramManagedPost.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: expect.arrayContaining([
            expect.objectContaining({
              status: TelegramManagedPostStatus.SCHEDULED,
            }),
            expect.objectContaining({
              status: TelegramManagedPostStatus.PUBLISHED,
              publishedAt: expect.objectContaining({
                lte: expect.any(Date),
              }),
            }),
          ]),
        }),
      }),
    );
    expect(result.items).toEqual([
      expect.objectContaining({
        id: 'scheduled-real',
        status: 'SCHEDULED',
      }),
    ]);
  });

  it('keeps published posts published when an unrelated remote scheduled message matches their text', async () => {
    const { service, update } = setup(
      {
        id: 'published',
        title: 'Published',
        status: TelegramManagedPostStatus.PUBLISHED,
        text: 'Published text',
        imageUrls: [],
        scheduledAt: null,
        publishedAt: new Date('2026-07-21T17:15:00.000Z'),
        telegramMessageIds: ['38'],
        telegramMessageUrls: ['https://t.me/example/38'],
      },
      {
        published: [
          {
            id: '38',
            html: 'Published text',
            text: 'Published text',
            date: '2026-07-21T17:15:00.000Z',
            hasMedia: false,
          },
        ],
        scheduled: [
          {
            id: '88',
            html: 'Published text',
            text: 'Published text',
            date: '2026-07-29T17:15:00.000Z',
            hasMedia: false,
          },
        ],
      },
    );

    await service.syncManagedPosts('user', 'channel');

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'published' }),
        data: expect.objectContaining({
          status: TelegramManagedPostStatus.PUBLISHED,
          telegramRemoteStatus: TelegramManagedPostRemoteStatus.PUBLISHED,
          scheduledAt: null,
          publishedAt: new Date('2026-07-21T17:15:00.000Z'),
        }),
      }),
    );
  });

  it('ignores a colliding published id and promotes only the confidently matched actual post', async () => {
    const { service, update } = setup(
      {
        id: 'scheduled',
        title: 'A real post',
        status: TelegramManagedPostStatus.SCHEDULED,
        text: 'A real post',
        imageUrls: [],
        scheduledAt: new Date('2026-07-27T17:15:00.000Z'),
        publishedAt: null,
        telegramScheduledMessageIds: ['2806'],
        telegramMessageIds: [],
        telegramMessageUrls: [],
      },
      {
        published: [
          {
            id: '2806',
            html: 'Completely different old post',
            text: 'Completely different old post',
            date: '2026-07-27T16:00:00.000Z',
            hasMedia: false,
          },
        ],
        recentPublished: [
          {
            id: '2806',
            html: 'Completely different old post',
            text: 'Completely different old post',
            date: '2026-07-27T16:00:00.000Z',
            hasMedia: false,
            groupedId: null,
          },
          {
            id: '4427',
            html: 'A real post',
            text: 'A real post',
            date: '2026-07-27T17:15:02.000Z',
            hasMedia: false,
            groupedId: null,
          },
        ],
      },
      { telegramChatId: '-1003976683330' },
    );

    await service.syncManagedPosts('user', 'channel');

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'scheduled' }),
        data: expect.objectContaining({
          status: TelegramManagedPostStatus.PUBLISHED,
          telegramRemoteStatus: TelegramManagedPostRemoteStatus.PUBLISHED,
          scheduledAt: null,
          publishedAt: new Date('2026-07-27T17:15:02.000Z'),
          telegramMessageIds: ['4427'],
          telegramMessageUrls: ['https://t.me/c/3976683330/4427'],
        }),
      }),
    );
  });

  it('marks a manual legacy mismatch without overwriting its id or url', async () => {
    const { service, update } = setup(
      {
        id: 'manual',
        title: 'A real post',
        status: TelegramManagedPostStatus.PUBLISHED,
        text: 'A real post',
        imageUrls: [],
        scheduledAt: null,
        publishedAt: new Date('2026-07-27T17:15:00.000Z'),
        telegramScheduledMessageIds: [],
        telegramMessageIds: ['4427'],
        telegramMessageUrls: ['https://t.me/c/3976683330/4427'],
        telegramLinkSource: 'MANUAL',
      },
      {
        published: [],
        recentPublished: [
          {
            id: '4430',
            html: 'A real post',
            text: 'A real post',
            date: '2026-07-27T17:15:02.000Z',
            hasMedia: false,
            groupedId: null,
          },
        ],
      },
    );

    await service.syncManagedPosts('user', 'channel');

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'manual' }),
        data: expect.objectContaining({
          telegramIdVerificationStatus: 'MISMATCH',
        }),
      }),
    );
    for (const call of update.mock.calls) {
      expect(call[0].data).not.toHaveProperty('telegramMessageIds');
      expect(call[0].data).not.toHaveProperty('telegramMessageUrls');
    }
  });

  it('does not repair imported Telegram links while loading managed posts', async () => {
    const repairedPost = {
      id: 'imported-failed',
      title: 'Не плутай зайнятість із продуктивністю',
      origin: 'TELEGRAM',
      remoteImportKey: 'message:2742',
      status: TelegramManagedPostStatus.PUBLISHED,
      telegramRemoteStatus: TelegramManagedPostRemoteStatus.PUBLISHED,
      text: 'Не плутай зайнятість із продуктивністю',
      imageUrls: [],
      scheduledAt: null,
      publishedAt: new Date('2026-07-27T12:10:00.000Z'),
      telegramMessageIds: ['3001'],
      telegramMessageUrls: ['https://t.me/c/1590085922/3001'],
      lastError: null,
      assignedMemberId: 'member-1',
      icon: null,
      group: null,
      assignedMember: {
        id: 'member-1',
        workspaceId: 'workspace',
        user: { name: 'Matthew', email: 'm@example.com' },
        avatarIcon: null,
        role: 'MEMBER',
      },
    };
    const update = jest.fn().mockResolvedValue(repairedPost);
    const prisma = {
      telegramManagedPost: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([
            {
              id: 'imported-failed',
              title: 'Не плутай зайнятість із продуктивністю',
              origin: 'TELEGRAM',
              remoteImportKey: 'message:2742',
              status: TelegramManagedPostStatus.FAILED,
              telegramRemoteStatus: TelegramManagedPostRemoteStatus.MISSING,
              text: 'Не плутай зайнятість із продуктивністю',
              imageUrls: [],
              scheduledAt: new Date('2026-07-27T12:09:00.000Z'),
              publishedAt: null,
              telegramMessageIds: ['2742'],
              telegramMessageUrls: [],
              lastError: null,
              assignedMemberId: 'member-1',
            },
          ])
          .mockResolvedValue([repairedPost]),
        count: jest.fn().mockResolvedValue(1),
        findFirst: jest.fn().mockResolvedValue(null),
        update,
      },
      telegramPost: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      telegramManagedPostRevision: {
        create: jest.fn().mockResolvedValue({}),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      telegramChannel: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ assignedMemberId: 'member-1' }),
      },
      workspaceMember: {
        findFirst: jest.fn().mockResolvedValue({ id: 'member-1' }),
      },
      $queryRaw: jest.fn().mockResolvedValue([{ count: 0n }]),
      $transaction: jest
        .fn()
        .mockImplementation(async (callback) => callback(prisma)),
    };
    const mtprotoClient = {
      getManagedPostMessages: jest.fn().mockResolvedValue({
        published: [],
        scheduled: [],
        recentPublished: [
          {
            id: '3001',
            text: 'Не плутай зайнятість із продуктивністю',
            html: 'Не плутай зайнятість із продуктивністю',
            date: '2026-07-27T12:10:00.000Z',
            hasMedia: false,
          },
        ],
      }),
    };
    const service = createTelegramChannelsTestHarness(
      prisma as never,
      {} as never,
      { clearByPrefix: jest.fn() } as never,
      {} as never,
      mtprotoClient as never,
      {} as never,
      {} as never,
    );
    service['workspace'] = jest.fn().mockResolvedValue('workspace');
    service['findOne'] = jest.fn().mockResolvedValue({
      id: 'channel',
      username: 'mentor_samorozvytok',
      telegramChatId: '-1001590085922',
    });
    service['connectedAccount'] = jest.fn().mockResolvedValue({});
    service['accountCredentials'] = jest.fn().mockReturnValue({
      apiId: '1',
      apiHash: 'hash',
      session: 'session',
    });
    service.reconcileDueManagedPosts = jest.fn().mockResolvedValue({});

    const result = await service.managedPosts('user', 'channel');

    expect(mtprotoClient.getManagedPostMessages).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(result.items[0]).toEqual(
      expect.objectContaining({
        id: 'imported-failed',
        status: TelegramManagedPostStatus.FAILED,
        telegramRemoteStatus: TelegramManagedPostRemoteStatus.MISSING,
      }),
    );
  });
});
