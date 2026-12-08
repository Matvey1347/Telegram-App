import { TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID } from '@api/telegram/shared/imports/telegram-source-access.service';
import {
  publishTelegramPost,
  type TelegramPublishPostParams,
} from '@api/telegram/shared/mtproto/telegram-mtproto-publish-post';
import { Api } from 'telegram';
import {
  TelegramManagedPostRemoteStatus,
  TelegramManagedPostStatus,
  TelegramSourceType,
} from '@prisma/client';
import { TelegramChannelsService } from './telegram-channels.service';
import {
  createTelegramChannelsTestHarness,
  type TelegramChannelsTestHarness,
} from './__fixtures__/telegram-channels.test-harness';
import { scheduledTaskWakeNotifier } from '../../../common/scheduled-task-wake-notifier';
import { ManagedPostScheduleCheckpointConflict } from './telegram-managed-post-schedule-admission';
import { TelegramPublicationScheduleElapsed } from '@api/telegram/shared/mtproto/telegram-publication-deadline';

describe('Telegram managed post scheduled identity', () => {
  beforeAll(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-08-08T08:00:00.000Z'));
  });
  afterAll(() => jest.useRealTimers());

  const setup = (
    status: TelegramManagedPostStatus,
    scheduledIds: string[],
    verifiedSchedule = false,
  ) => {
    const post = {
      id: 'post',
      workspaceId: 'workspace',
      telegramChannelId: 'channel',
      title: 'Post',
      text: 'A real post',
      imageUrls: [],
      status,
      scheduledAt:
        status === 'SCHEDULED' ? new Date('2026-08-10T08:00:00Z') : null,
      telegramScheduledMessageIds: scheduledIds,
      telegramMessageIds: [],
      telegramMessageUrls: [],
      telegramRemoteStatus: TelegramManagedPostRemoteStatus.NONE,
      sourceType: status === 'SCHEDULED' ? TelegramSourceType.MTPROTO : null,
      sourceId: status === 'SCHEDULED' ? 'account' : null,
      groupId: null,
      ...(verifiedSchedule && {
        origin: 'SYSTEM',
        telegramLinkSource: 'AUTO',
        scheduleMode: 'TELEGRAM_NATIVE',
      }),
    };
    let stored = post as Record<string, unknown>;
    const update = jest.fn().mockImplementation(async ({ data }) => {
      stored = { ...stored, ...data };
      return stored;
    });
    const prisma = {
      telegramManagedPostNativeRecovery: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({}),
      },
      telegramManagedPostScheduleAdmission: {
        create: jest.fn().mockResolvedValue({ postId: post.id }),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      telegramManagedPost: {
        count: jest.fn().mockResolvedValue(1),
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn(async (query?: {where?: {id?: {not?: string}}}) => query?.where?.id?.not === post.id ? null : post),
        update,
        updateMany: jest.fn(({ data }: { data: Record<string, unknown> }) => {
          stored = { ...stored, ...data };
          return Promise.resolve({ count: 1 });
        }),
        findUnique: jest.fn().mockImplementation(async () => stored),
      },
      telegramChannel: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'channel',
          workspaceId: 'workspace',
          isActive: true,
          username: null,
          telegramChatId: '-1001590085922',
        }),
      },
      $transaction: jest.fn().mockImplementation(async (fn) => fn(prisma)),
    };
    const mtproto = {
      publishPost: jest.fn(
        async ({ beforeSend }: TelegramPublishPostParams) => {
          await beforeSend?.();
          return ['2806'];
        },
      ),
      deleteScheduledPost: jest.fn().mockResolvedValue(undefined),
    };
    const service = createTelegramChannelsTestHarness(
      prisma as never,
      {} as never,
      { clearByPrefix: jest.fn() } as never,
      {} as never,
      mtproto as never,
      {
        sourcesForChannel: jest.fn().mockResolvedValue([
          {
            sourceId: 'account',
            sourceType: TelegramSourceType.MTPROTO,
            permissions: {
              canPostMessages: true,
              ...(verifiedSchedule && { canDeleteMessages: true }),
            },
          },
        ]),
      } as never,
      {} as never,
    );
    service['workspace'] = jest.fn().mockResolvedValue('workspace');
    service['createManagedPostRevision'] = jest
      .fn()
      .mockResolvedValue(undefined);
    service['resolveInternalPostLinksForPublish'] = jest
      .fn()
      .mockResolvedValue('A real post');
    service['connectedAccount'] = jest
      .fn()
      .mockResolvedValue({ id: 'account', telegramUserId: '1234' });
    service['accountCredentials'] = jest.fn().mockReturnValue({
      apiId: '1',
      apiHash: 'hash',
      session: 'session',
    });
    service['attachManagedPostIcons'] = jest.fn(async (rows) => rows) as never;
    return { service, update, mtproto, prisma };
  };

  it('stores scheduled ids separately and exposes no public permalink', async () => {
    const { service, update } = setup(TelegramManagedPostStatus.DRAFT, []);
    const wake = jest.fn();
    scheduledTaskWakeNotifier.on('changed', wake);
    try {
      await service.scheduleManagedPost('user', 'channel', 'post', {
        scheduledAt: '2026-08-10T12:00:00.000Z',
      });
    } finally {
      scheduledTaskWakeNotifier.off('changed', wake);
    }
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: TelegramManagedPostStatus.SCHEDULED,
          telegramRemoteStatus: TelegramManagedPostRemoteStatus.SCHEDULED,
          telegramScheduledMessageIds: ['2806'],
          telegramMessageIds: [],
          telegramMessageUrls: [],
          telegramIdVerificationStatus: 'UNVERIFIED',
          nativeTelegramChatId: '-1001590085922',
          nativeTelegramUserId: '1234',
        }),
      }),
    );
    expect(wake).toHaveBeenCalledWith('telegram.managed_posts.reconcile_due');
  });

  it('does not enter native replacement when an initial schedule sees old successful delivery', async () => {
    const { service, mtproto, prisma, update } = setup(
      TelegramManagedPostStatus.SCHEDULED,
      ['2806'],
      true,
    );
    await expect(
      service.scheduleManagedPost(
        'user',
        'channel',
        'post',
        { scheduledAt: '2026-08-10T12:00:00.000Z' },
        undefined,
        { initialScheduleOnly: true },
      ),
    ).rejects.toBeInstanceOf(ManagedPostScheduleCheckpointConflict);
    expect(prisma.telegramManagedPost.updateMany).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(mtproto.deleteScheduledPost).not.toHaveBeenCalled();
    expect(mtproto.publishPost).not.toHaveBeenCalled();
  });

  it('lets the trusted Direct checkpoint schedule its post while guarding manual publication', async () => {
    const { service, mtproto, prisma, update } = setup(
      TelegramManagedPostStatus.DRAFT,
      [],
    );
    const findOwned = jest.fn().mockResolvedValue({ id: 'direct-stage' });
    Object.assign(prisma, {
      crossPromotionDirectStage: { findFirst: findOwned },
    });
    await expect(
      service.publishManagedPostNow('user', 'channel', 'post', {}),
    ).rejects.toThrow('Direct promotion');
    const beforeNativeDispatch = jest.fn().mockResolvedValue(undefined);
    const afterSchedulePersisted = jest.fn().mockResolvedValue(undefined);
    await service.scheduleManagedPost(
      'user',
      'channel',
      'post',
      { scheduledAt: '2026-08-10T12:00:00.123Z' },
      undefined,
      {
        initialScheduleOnly: true,
        beforeNativeDispatch,
        afterSchedulePersisted,
      },
    );
    expect(findOwned).toHaveBeenCalledTimes(1);
    expect(beforeNativeDispatch).toHaveBeenCalledTimes(1);
    expect(afterSchedulePersisted).toHaveBeenCalledTimes(1);
    expect(mtproto.publishPost).toHaveBeenCalledTimes(1);
    const projections: unknown[][] = update.mock.calls;
    const projection = projections.at(-1)?.[0] as
      | { data: { scheduledAt: Date } }
      | undefined;
    expect(projection?.data.scheduledAt).toEqual(
      new Date('2026-08-10T12:00:00.123Z'),
    );
  });

  it('commits durable native ACK without visiting unrelated group rows', async () => {
    const { service, mtproto, prisma, update } = setup(
      TelegramManagedPostStatus.DRAFT,
      [],
    );
    const post = (await prisma.telegramManagedPost.findFirst()) as {
      groupId: string | null;
    };
    post.groupId = 'advertising-group';
    const credentials = {
      apiId: '1',
      apiHashEncrypted: 'fixture',
      apiHashIv: 'fixture',
      apiHashAuthTag: 'fixture',
      sessionEncrypted: null,
      sessionIv: null,
      sessionAuthTag: null,
    };
    service['connectedAccount'] = jest.fn().mockResolvedValue({
      id: 'account',
      telegramUserId: '1234',
      updatedAt: new Date(),
      ...credentials,
    });
    Object.assign(prisma, {
      telegramUserAccountIntegration: {
        findUnique: jest.fn().mockResolvedValue(credentials),
      },
    });
    const check = jest.fn().mockResolvedValue(undefined);
    mtproto.publishPost.mockImplementationOnce(
      async ({ beforeSend, beforeEachSend }) => {
        await beforeSend?.();
        await beforeEachSend?.();
        return ['2807'];
      },
    );
    await service.scheduleManagedPost(
      'user',
      'channel',
      'post',
      {
        scheduledAt: '2026-08-10T12:00:00.123Z',
      },
      undefined,
      {
        initialScheduleOnly: true,
        beforeNativePublicationMutation: check,
      },
    );
    expect(check).toHaveBeenCalledTimes(1);
    expect(
      prisma.telegramManagedPostScheduleAdmission.deleteMany,
    ).toHaveBeenCalledWith({ where: { postId: 'post' } });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          telegramScheduledMessageIds: ['2807'],
        }) as unknown,
      }),
    );
    expect(prisma.telegramManagedPost.findMany).toHaveBeenCalledTimes(1);
  });

  it('retains the original pre-admission failure for a durable draft worker retry', async () => {
    const { service, mtproto, prisma, update } = setup(
      TelegramManagedPostStatus.DRAFT,
      [],
    );
    const failure = new Error('Temporary MTProto connect failure');
    mtproto.publishPost.mockRejectedValueOnce(failure);
    await expect(
      service.scheduleManagedPost(
        'user',
        'channel',
        'post',
        {
          scheduledAt: '2026-08-10T12:00:00.123Z',
        },
        undefined,
        { initialScheduleOnly: true, keepDraftOnFailure: true },
      ),
    ).rejects.toBe(failure);
    expect(
      prisma.telegramManagedPostScheduleAdmission.create,
    ).not.toHaveBeenCalled();
    expect(prisma.telegramManagedPost.updateMany).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('distinguishes native preparation failure from an admitted send with a lost response', async () => {
    const scheduledAt = '2026-08-10T12:00:00.123Z';
    const first = setup(TelegramManagedPostStatus.DRAFT, []);
    first.mtproto.publishPost.mockRejectedValueOnce(
      new Error('Connection failed before sending'),
    );
    await expect(
      first.service.scheduleManagedPost('user', 'channel', 'post', {
        scheduledAt,
      }),
    ).rejects.toThrow('Connection failed');
    const preparedFailure =
      first.prisma.telegramManagedPost.updateMany.mock.calls.find(
        ([call]) => call.data.telegramRemoteStatus != null,
      )?.[0];
    expect(preparedFailure?.data.telegramRemoteStatus).toBe(
      TelegramManagedPostRemoteStatus.NONE,
    );
    expect(
      first.prisma.telegramManagedPostScheduleAdmission.create,
    ).not.toHaveBeenCalled();

    const second = setup(TelegramManagedPostStatus.DRAFT, []);
    second.mtproto.publishPost.mockImplementationOnce(
      async ({ beforeSend }) => {
        await beforeSend?.();
        throw new Error('Telegram response lost after dispatch');
      },
    );
    await expect(
      second.service.scheduleManagedPost('user', 'channel', 'post', {
        scheduledAt,
      }),
    ).rejects.toThrow('Telegram response lost');
    const unknownFailure =
      second.prisma.telegramManagedPost.updateMany.mock.calls.find(
        ([call]) => call.data.telegramRemoteStatus != null,
      )?.[0];
    expect(unknownFailure?.data.telegramRemoteStatus).toBe(
      TelegramManagedPostRemoteStatus.UNKNOWN,
    );
    expect(
      second.prisma.telegramManagedPostScheduleAdmission.create,
    ).toHaveBeenCalledTimes(1);
    const admissionWrites = second.prisma.telegramManagedPostScheduleAdmission
      .create.mock.calls as unknown[][];
    expect(admissionWrites[0]?.[0]).toMatchObject({
      data: {
        nativeSourceId: 'account',
        nativeTelegramUserId: '1234',
        nativeBookedAt: new Date(scheduledAt),
        postId: 'post',
        workspaceId: 'workspace',
        channelId: 'channel',
      },
    });
    expect(
      second.prisma.telegramManagedPostScheduleAdmission.deleteMany,
    ).not.toHaveBeenCalled();
  });

  it('does not cancel or send when an existing native schedule has no verified ownership', async () => {
    const { service, update, mtproto } = setup(
      TelegramManagedPostStatus.SCHEDULED,
      ['101'],
    );
    await expect(
      service.scheduleManagedPost('user', 'channel', 'post', {
        scheduledAt: '2026-08-10T12:00:00.000Z',
      }),
    ).rejects.toThrow('Existing native schedule requires reconciliation');
    expect(mtproto.deleteScheduledPost).not.toHaveBeenCalled();
    expect(mtproto.publishPost).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('retains the original native admission and fences a stale failure projection', async () => {
    const { service, mtproto, prisma } = setup(
      TelegramManagedPostStatus.DRAFT,
      [],
    );
    const conflict = new ManagedPostScheduleCheckpointConflict(
      'Lease lost before failure persist',
    );
    const beforeFailurePersist = jest.fn().mockRejectedValue(conflict);
    mtproto.publishPost.mockImplementationOnce(async ({ beforeSend }) => {
      await beforeSend?.();
      throw new Error('Telegram response lost after dispatch');
    });
    await expect(
      service.scheduleManagedPost(
        'user',
        'channel',
        'post',
        {
          scheduledAt: '2026-08-10T12:00:00.000Z',
        },
        undefined,
        { beforeFailurePersist },
      ),
    ).rejects.toBe(conflict);
    expect(beforeFailurePersist).toHaveBeenCalledWith(prisma);
    expect(
      prisma.telegramManagedPostScheduleAdmission.create,
    ).toHaveBeenCalledTimes(1);
    expect(
      prisma.telegramManagedPostScheduleAdmission.deleteMany,
    ).not.toHaveBeenCalled();
    expect(
      prisma.telegramManagedPost.updateMany.mock.calls.map(
        ([call]) => call.data.status,
      ),
    ).not.toContain('FAILED');
  });

  it('never dispatches a checkpointed native schedule without immutable sender identity', async () => {
    const { service, mtproto, prisma } = setup(
      TelegramManagedPostStatus.DRAFT,
      [],
    );
    service['connectedAccount'] = jest
      .fn()
      .mockResolvedValue({ id: 'account', telegramUserId: null });
    await expect(
      service.scheduleManagedPost(
        'user',
        'channel',
        'post',
        {
          scheduledAt: '2026-08-10T12:00:00.000Z',
        },
        undefined,
        { beforeNativeDispatch: jest.fn() },
      ),
    ).rejects.toThrow('original Telegram sender and destination');
    expect(mtproto.publishPost).not.toHaveBeenCalled();
    expect(
      prisma.telegramManagedPostScheduleAdmission.create,
    ).not.toHaveBeenCalled();
  });

  it('fences a preflight media normalization write before native admission', async () => {
    const { service, update, mtproto, prisma } = setup(
      TelegramManagedPostStatus.DRAFT,
      [],
    );
    service['persistImageUrls'] = jest
      .fn()
      .mockResolvedValue(['https://example.invalid/normalized.png']);
    const conflict = new ManagedPostScheduleCheckpointConflict(
      'Lease expired during media preparation',
    );
    const beforePreparationPersist = jest.fn().mockRejectedValue(conflict);
    await expect(
      service.scheduleManagedPost(
        'user',
        'channel',
        'post',
        {
          scheduledAt: '2026-08-10T12:00:00.000Z',
        },
        undefined,
        { beforePreparationPersist },
      ),
    ).rejects.toBe(conflict);
    expect(beforePreparationPersist).toHaveBeenCalledWith(prisma);
    expect(update).not.toHaveBeenCalled();
    expect(mtproto.publishPost).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'returns the typed native checkpoint rejection without failing the post (transport cleanup fails: %s)',
    async (failClose) => {
      const { service, update, mtproto, prisma } = setup(
        TelegramManagedPostStatus.DRAFT,
        [],
      );
      const conflict = new ManagedPostScheduleCheckpointConflict(
        'The placement no longer owns this schedule',
      );
      const beforeLocalPersist = jest.fn();
      const beforeNativeDispatch = jest.fn().mockRejectedValue(conflict);
      const sendText = jest.fn();
      const close = failClose
        ? jest
            .fn()
            .mockRejectedValue(new Error('Synthetic transport close failed'))
        : jest.fn().mockResolvedValue(undefined);
      mtproto.publishPost.mockImplementationOnce((params) =>
        publishTelegramPost(
          {
            create: jest.fn().mockResolvedValue({
              getMe: jest.fn().mockResolvedValue({ id: 1234 }),
            }),
            close,
            resolve: jest.fn().mockResolvedValue({
              entity: {},
              peer: new Api.InputPeerEmpty(),
            }),
            parse: (text) => ({ text, entities: [] }),
            downloadImage: jest.fn(),
            sendText,
            serialize: jest.fn(),
          },
          params,
        ),
      );

      await expect(
        service.scheduleManagedPost(
          'user',
          'channel',
          'post',
          {
            scheduledAt: '2026-08-10T12:00:00.000Z',
          },
          undefined,
          { beforeLocalPersist, beforeNativeDispatch },
        ),
      ).rejects.toBe(conflict);
      expect(close).toHaveBeenCalledTimes(1);
      expect(beforeLocalPersist).not.toHaveBeenCalled();
      expect(beforeNativeDispatch).toHaveBeenCalledTimes(1);
      expect(beforeNativeDispatch).toHaveBeenCalledWith(prisma);
      expect(
        prisma.telegramManagedPostScheduleAdmission.create.mock
          .invocationCallOrder[0],
      ).toBeLessThan(beforeNativeDispatch.mock.invocationCallOrder[0]);
      expect(sendText).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
      expect(
        prisma.telegramManagedPost.updateMany.mock.calls.map(
          ([{ data }]) => data.status,
        ),
      ).not.toContain(TelegramManagedPostStatus.FAILED);
    },
  );

  it('can retry with the local source when the booked time elapses before native admission', async () => {
    const { service, mtproto, prisma } = setup(
      TelegramManagedPostStatus.DRAFT,
      [],
    );
    const previousClock = new Date();
    const bookedAt = new Date(previousClock.getTime() + 1_000);
    const beforeNativeDispatch = jest.fn();
    const sendText = jest.fn();
    mtproto.publishPost.mockImplementationOnce((params) =>
      publishTelegramPost(
        {
          create: () => {
            jest.setSystemTime(bookedAt);
            return Promise.resolve({} as never);
          },
          close: () => Promise.reject(new Error('Synthetic close error')),
          resolve: jest.fn(),
          parse: (text) => ({ text, entities: [] }),
          downloadImage: jest.fn(),
          sendText,
          serialize: jest.fn(),
        },
        params,
      ),
    );
    try {
      await expect(
        service.scheduleManagedPost(
          'user',
          'channel',
          'post',
          {
            scheduledAt: bookedAt.toISOString(),
          },
          undefined,
          { allowOverdueLocal: true, beforeNativeDispatch },
        ),
      ).rejects.toMatchObject({
        retryWithLocalSource: true,
      });
      expect(
        prisma.telegramManagedPostScheduleAdmission.create,
      ).not.toHaveBeenCalled();
      expect(beforeNativeDispatch).not.toHaveBeenCalled();
      expect(sendText).not.toHaveBeenCalled();
      expect(
        prisma.telegramManagedPost.updateMany.mock.calls.map(
          ([{ data }]) => data.status,
        ),
      ).not.toContain(TelegramManagedPostStatus.FAILED);
    } finally {
      jest.setSystemTime(previousClock);
    }
  });

  it('retains a committed native admission if the Telegram second elapses after admission, even with LOCAL fallback enabled', async () => {
    const { service, mtproto, prisma } = setup(
      TelegramManagedPostStatus.DRAFT,
      [],
    );
    mtproto.publishPost.mockImplementationOnce(async ({ beforeSend }) => {
      await beforeSend?.();
      throw new TelegramPublicationScheduleElapsed();
    });
    await expect(
      service.scheduleManagedPost(
        'user',
        'channel',
        'post',
        { scheduledAt: '2026-08-10T12:00:00.901Z' },
        undefined,
        { allowOverdueLocal: true, beforeNativeDispatch: jest.fn() },
      ),
    ).rejects.not.toHaveProperty('retryWithLocalSource', true);
    expect(
      prisma.telegramManagedPostScheduleAdmission.create,
    ).toHaveBeenCalledTimes(1);
    expect(
      prisma.telegramManagedPostScheduleAdmission.deleteMany,
    ).not.toHaveBeenCalled();
  });

  it('passes the checkpoint through native replacement before it can cancel the old schedule', async () => {
    const { service, update, mtproto, prisma } = setup(
      TelegramManagedPostStatus.SCHEDULED,
      ['101'],
      true,
    );
    const conflict = new ManagedPostScheduleCheckpointConflict(
      'The original placement has changed',
    );
    const beforeNativeDispatch = jest.fn().mockRejectedValue(conflict);
    const cancelOrSend = jest.fn();
    mtproto.publishPost.mockImplementationOnce(async (params) => {
      expect(params.replacement).toBeDefined();
      await params.beforeSend?.();
      cancelOrSend();
      return ['202'];
    });

    await expect(
      service.scheduleManagedPost(
        'user',
        'channel',
        'post',
        {
          scheduledAt: '2026-08-10T12:00:00.000Z',
        },
        undefined,
        { beforeNativeDispatch },
      ),
    ).rejects.toBe(conflict);
    expect(beforeNativeDispatch).toHaveBeenCalledWith(prisma);
    expect(cancelOrSend).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(
      prisma.telegramManagedPost.updateMany.mock.calls.map(
        ([{ data }]) => data.status,
      ),
    ).not.toContain(TelegramManagedPostStatus.FAILED);
  });

  it('keeps schedule admission unresolved when Telegram returns no scheduled message id', async () => {
    const { service, update, mtproto, prisma } = setup(
      TelegramManagedPostStatus.DRAFT,
      [],
    );
    mtproto.publishPost.mockImplementationOnce(async ({ beforeSend }) => {
      await beforeSend?.();
      return [];
    });

    await expect(
      service.scheduleManagedPost('user', 'channel', 'post', {
        scheduledAt: '2026-08-10T12:00:00.000Z',
      }),
    ).rejects.toThrow(
      'Telegram did not confirm the scheduled post. Verify the Telegram schedule before retrying.',
    );
    expect(prisma.telegramManagedPost.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: TelegramManagedPostStatus.FAILED,
        }),
      }),
    );
    expect(
      prisma.telegramManagedPostScheduleAdmission.deleteMany,
    ).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: TelegramManagedPostStatus.SCHEDULED,
        }),
      }),
    );
  });

  it('rejects local scheduling before persistence when this runtime has no bot token', async () => {
    const { service, update } = setup(TelegramManagedPostStatus.DRAFT, []);
    service['sourcesForChannel'] = jest.fn().mockResolvedValue([
      {
        sourceId: TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID,
        sourceType: TelegramSourceType.BOT,
        permissions: { canPostMessages: true },
      },
    ]);
    service['isProductionDeliveryRuntime'] = jest.fn().mockReturnValue(true);
    service['botTokenForSource'] = jest
      .fn()
      .mockRejectedValue(new Error('System bot is not configured'));

    await expect(
      service.scheduleManagedPost('user', 'channel', 'post', {
        scheduledAt: '2026-08-10T12:00:00.000Z',
      }),
    ).rejects.toThrow('System bot is not configured');
    expect(update).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ scheduleMode: 'LOCAL' }),
      }),
    );
  });

  it('executes reversed batch input in chronological order', async () => {
    const posts = [
      {
        id: 'a',
        title: 'A',
        status: TelegramManagedPostStatus.DRAFT,
        origin: 'SYSTEM',
        scheduledAt: null,
      },
      {
        id: 'b',
        title: 'B',
        status: TelegramManagedPostStatus.DRAFT,
        origin: 'SYSTEM',
        scheduledAt: null,
      },
    ];
    const prisma = {
      telegramManagedPost: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce(posts)
          .mockResolvedValueOnce([]),
      },
    };
    const service = createTelegramChannelsTestHarness(
      prisma as never,
      {} as never,
      { clearByPrefix: jest.fn() } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    service['workspace'] = jest.fn().mockResolvedValue('workspace');
    service['findOne'] = jest.fn().mockResolvedValue({ id: 'channel' });
    const execution: string[] = [];
    service['publishManagedPost'] = jest.fn(
      async (_workspace, _channel, postId, at) => {
        execution.push(postId);
        return { status: TelegramManagedPostStatus.SCHEDULED, scheduledAt: at };
      },
    ) as never;
    await service.scheduleManagedPostsBatch('user', 'channel', {
      items: [
        { postId: 'b', scheduledAt: '2026-08-10T12:15:00.000Z' },
        { postId: 'a', scheduledAt: '2026-08-10T08:15:00.000Z' },
      ],
    });
    expect(execution).toEqual(['a', 'b']);
  });

  it('reports scheduled posts as unchanged or explicitly rescheduled', async () => {
    const posts = [
      {
        id: 'unchanged',
        title: 'Unchanged',
        status: TelegramManagedPostStatus.SCHEDULED,
        origin: 'SYSTEM',
        scheduledAt: new Date('2026-08-10T09:00:00.000Z'),
      },
      {
        id: 'moved',
        title: 'Moved',
        status: TelegramManagedPostStatus.SCHEDULED,
        origin: 'SYSTEM',
        scheduledAt: new Date('2026-08-10T10:00:00.000Z'),
      },
    ];
    const prisma = {
      telegramManagedPost: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce(posts)
          .mockResolvedValueOnce([]),
      },
    };
    const service = createTelegramChannelsTestHarness(
      prisma as never,
      {} as never,
      { clearByPrefix: jest.fn() } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    service['workspace'] = jest.fn().mockResolvedValue('workspace');
    service['findOne'] = jest.fn().mockResolvedValue({ id: 'channel' });
    service['publishManagedPost'] = jest.fn(
      async (_workspace, _channel, _postId, at) => ({
        status: TelegramManagedPostStatus.SCHEDULED,
        scheduledAt: at,
      }),
    ) as never;

    const result = await service.scheduleManagedPostsBatch('user', 'channel', {
      items: [
        {
          postId: 'unchanged',
          scheduledAt: '2026-08-10T09:00:00.000Z',
        },
        { postId: 'moved', scheduledAt: '2026-08-10T12:00:00.000Z' },
      ],
    });

    expect(service['publishManagedPost']).toHaveBeenCalledTimes(1);
    expect(result.results).toEqual([
      expect.objectContaining({
        postId: 'unchanged',
        action: 'SCHEDULED',
        previousScheduledAt: '2026-08-10T09:00:00.000Z',
        message: 'Post 1/2 already scheduled at 2026-08-10T09:00:00.000Z',
      }),
      expect.objectContaining({
        postId: 'moved',
        action: 'MOVED',
        previousScheduledAt: '2026-08-10T10:00:00.000Z',
        scheduledAt: '2026-08-10T12:00:00.000Z',
        message:
          'Post 2/2 rescheduled from 2026-08-10T10:00:00.000Z to 2026-08-10T12:00:00.000Z',
      }),
    ]);
  });

  it('does not release an imported Telegram reservation that cannot be moved', async () => {
    const imported = {
      id: 'imported',
      title: 'Imported scheduled post',
      status: TelegramManagedPostStatus.SCHEDULED,
      origin: 'TELEGRAM',
      scheduledAt: new Date('2026-08-10T10:00:00.000Z'),
    };
    const draft = {
      id: 'draft',
      title: 'Draft',
      status: TelegramManagedPostStatus.DRAFT,
      origin: 'SYSTEM',
      scheduledAt: null,
    };
    const prisma = {
      telegramManagedPost: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([imported, draft])
          .mockResolvedValueOnce([{ scheduledAt: imported.scheduledAt }]),
      },
    };
    const service = createTelegramChannelsTestHarness(
      prisma as never,
      {} as never,
      { clearByPrefix: jest.fn() } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    service['workspace'] = jest.fn().mockResolvedValue('workspace');
    service['findOne'] = jest.fn().mockResolvedValue({ id: 'channel' });

    await expect(
      service.scheduleManagedPostsBatch('user', 'channel', {
        items: [
          { postId: 'imported', scheduledAt: '2026-08-10T12:00:00.000Z' },
          { postId: 'draft', scheduledAt: '2026-08-10T10:00:00.000Z' },
        ],
      }),
    ).rejects.toThrow('already occupied');
    expect(prisma.telegramManagedPost.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: { notIn: [] } }),
      }),
    );
  });

  it('repairs an A-to-B-to-C chain with exact tokens and more than 25 dependants', async () => {
    const makePost = (id: string, target: string) => ({
      id,
      text: `[previous](tg-post:${target})`,
      scheduledAt: new Date('2026-08-10T12:00:00.000Z'),
      publishMode: 'IMAGES_THEN_TEXT',
    });
    const manyForA = Array.from({ length: 30 }, (_, index) =>
      makePost(index === 0 ? 'b' : `b-${index}`, 'a'),
    );
    const prisma = {
      telegramManagedPost: {
        findMany: jest.fn().mockImplementation(({ where }) => {
          const needle = where.text.contains as string;
          if (needle === 'tg-post:a') {
            return Promise.resolve([
              ...manyForA,
              makePost('wrong-prefix', 'ab'),
            ]);
          }
          if (needle === 'tg-post:b')
            return Promise.resolve([makePost('c', 'b')]);
          return Promise.resolve([]);
        }),
      },
    };
    const service = createTelegramChannelsTestHarness(
      prisma as never,
      {} as never,
      { clearByPrefix: jest.fn() } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const repaired: string[] = [];
    service['publishManagedPost'] = jest.fn(
      async (_workspace, _channel, id) => {
        repaired.push(id);
        return {};
      },
    ) as never;
    await service['repairScheduledPostDependants'](
      'workspace',
      'channel',
      'a',
      new Date('2026-08-10T08:00:00.000Z'),
    );
    await service['repairScheduledPostDependants'](
      'workspace',
      'channel',
      'b',
      new Date('2026-08-10T08:00:00.000Z'),
    );
    expect(repaired).toHaveLength(31);
    expect(repaired).toContain('b');
    expect(repaired).toContain('c');
    expect(repaired).not.toContain('wrong-prefix');
  });
});
