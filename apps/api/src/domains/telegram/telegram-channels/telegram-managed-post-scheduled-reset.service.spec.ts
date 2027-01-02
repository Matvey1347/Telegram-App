import { normalizeManagedPostMarkup } from './telegram-managed-post-identity-text';
import {
  TelegramManagedPostRemoteStatus,
  TelegramManagedPostStatus,
  TelegramSourceType,
} from '@prisma/client';
import { telegramPostsBadRequest } from './telegram-posts.errors';
import { rescheduleContext } from './telegram-managed-post-rescheduler.remote';
import { TelegramManagedPostScheduledResetService } from './telegram-managed-post-scheduled-reset.service';
import { TelegramManagedPostReschedulerService } from './telegram-managed-post-rescheduler.service';

function scheduledPost(id = 'post-1') {
  return {
    id,
    workspaceId: 'workspace-1',
    telegramChannelId: 'channel-1',
    title: `Post ${id}`,
    text: 'Body',
    imageUrls: [] as string[],
    buttonRows: null,
    origin: 'SYSTEM',
    remoteImportKey: `remote-${id}` as string | null,
    jsonImportKey: null,
    status: TelegramManagedPostStatus.SCHEDULED as TelegramManagedPostStatus,
    scheduledAt: new Date('2026-09-01T08:00:00.000Z'),
    scheduleMode: 'TELEGRAM_NATIVE',
    publishedAt: null,
    telegramScheduledMessageIds: ['101'],
    telegramMessageIds: ['101'],
    telegramMessageUrls: ['https://t.me/c/123/101'],
    telegramIdVerificationStatus: 'VERIFIED',
    telegramLinkSource: 'AUTO',
    telegramIdVerifiedAt: new Date('2026-08-25T08:00:00.000Z'),
    telegramIdLastCheckedAt: new Date('2026-08-25T08:00:00.000Z'),
    telegramRemoteStatus:
      TelegramManagedPostRemoteStatus.SCHEDULED as TelegramManagedPostRemoteStatus,
    lastTelegramSyncedAt: null,
    lastTelegramSyncNote: null,
    sourceType: TelegramSourceType.MTPROTO,
    sourceId: 'account-1',
    sourceWasPremium: false,
    captionLengthMaxUsed: 1024,
    messageLengthMaxUsed: 4096,
    publishMode: 'TEXT_ONLY',
    lastError: 'Old error',
    plannerFormatId: null,
    plannerSlotId: null,
    plannerRunId: null,
    plannerPlannedAt: null,
    plannerProvenance: null,
    assignedMemberId: 'member-1',
    icon: null,
    groupId: 'group-1' as string | null,
    groupPosition: 0,
    statusPosition: 0,
    sidebarPosition: 0,
    createdAt: new Date('2026-08-20T08:00:00.000Z'),
    updatedAt: new Date('2026-08-20T08:00:00.000Z'),
  };
}

function harness(options?: {
  posts?: ReturnType<typeof scheduledPost>[];
  postsAfterSync?: ReturnType<typeof scheduledPost>[];
}) {
  const posts = options?.posts ?? [scheduledPost()];
  const postsAfterSync = options?.postsAfterSync ?? posts;
  const findManyInputs: unknown[] = [];
  const updateInputs: Array<{
    where: Record<string, unknown>;
    data: Record<string, unknown>;
  }> = [];
  const tx = {
    telegramManagedPostNativeRecovery: {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    telegramManagedPost: {
      updateMany: jest
        .fn()
        .mockImplementation((input: (typeof updateInputs)[number]) => {
          updateInputs.push(input);
          return Promise.resolve({
            count:
              typeof input.where.id === 'string' ? 1 : postsAfterSync.length,
          });
        }),
    },
  };
  const prisma = {
    telegramChannel: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'channel-1',
        username: 'example',
        telegramChatId: '-100123',
        inviteLink: null,
        telegramAccessHash: 'hash',
      }),
    },
    telegramManagedPost: {
      count: jest.fn().mockResolvedValue(1),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockImplementation((input: unknown) => {
        findManyInputs.push(input);
        return Promise.resolve(postsAfterSync);
      }),
    },
    telegramManagedPostSendOperation: { count: jest.fn().mockResolvedValue(0) },
    telegramManagedPostNativeRecovery: {
      findFirst: jest.fn().mockResolvedValue(null),
    },
    $transaction: jest
      .fn()
      .mockImplementation((callback: (client: typeof tx) => Promise<number>) =>
        callback(tx),
      ),
  };
  const mtproto = {
    getScheduledHistory: jest.fn().mockResolvedValue([
      { id: '101', text: 'Body', hasMedia: false },
      { id: '102', text: 'Body', hasMedia: false },
    ]),
    getScheduledMessagesByIds: jest
      .fn()
      .mockImplementation(({ messageIds }: { messageIds: string[] }) =>
        Promise.resolve(messageIds.map((id) => ({ id }))),
      ),
    getManagedPostMessages: jest.fn().mockResolvedValue({
      published: [],
      recentPublished: [],
      recentPublishedComplete: true,
      scheduled: [],
    }),
    deleteScheduledPost: jest.fn().mockResolvedValue(undefined),
  };
  const support = {
    workspace: jest.fn().mockResolvedValue('workspace-1'),
    invalidateTelegramChannelReadCache: jest.fn(),
  };
  const access = {
    connectedAccount: jest.fn().mockResolvedValue({ id: 'account-1' }),
    mtprotoChannelReference: jest.fn().mockReturnValue({
      username: 'example',
      telegramChatId: '-100123',
      inviteLink: null,
      telegramAccessHash: 'hash',
    }),
    accountCredentials: jest.fn().mockReturnValue({
      apiId: '1',
      apiHash: 'api-hash',
      session: 'session',
    }),
    telegramMessageUrlsForPost: jest.fn().mockReturnValue([]),
  };
  const recoveryPublisherIds = jest.fn().mockResolvedValue(['account-1']);
  const recoveryAccess = { ...access, recoveryPublisherIds };
  const revisions = {
    createManagedPostRevisions: jest.fn().mockResolvedValue(undefined),
    createManagedPostRevision: jest.fn().mockResolvedValue(undefined),
  };
  const groups = {
    normalizePostGroupNumbering: jest.fn().mockResolvedValue(undefined),
  };
  const remoteSync = {
    syncManagedPosts: jest.fn().mockResolvedValue({ checked: posts.length }),
  };
  const publication = {
    publishManagedPost: jest.fn().mockResolvedValue({ id: 'rescheduled' }),
    returnManagedPostToDraft: jest.fn().mockResolvedValue({ id: 'draft' }),
  };
  const identity = {
    findPublishedIdentity: jest.fn().mockReturnValue(null),
    normalizedPlainText: (value: string) =>
      value.toLowerCase().replace(/\s+/g, ' ').trim(),
  };
  const rescheduler = new TelegramManagedPostReschedulerService(
    prisma as never,
    mtproto as never,
    support as never,
    recoveryAccess as never,
    revisions as never,
    groups as never,
    publication as never,
    identity as never,
  );
  const cancellation = {
    cancelScheduledManagedPost: jest
      .fn()
      .mockResolvedValue('native-cancel-acked:fixture'),
  };
  const service = new TelegramManagedPostScheduledResetService(
    prisma as never,
    support as never,
    revisions as never,
    groups as never,
    cancellation as never,
  );
  return {
    cancellation,
    service,
    rescheduler,
    access,
    recoveryPublisherIds,
    prisma,
    tx,
    mtproto,
    revisions,
    groups,
    remoteSync,
    publication,
    identity,
    updateInputs,
    findManyInputs,
  };
}

describe('TelegramManagedPostScheduledResetService', () => {
  it('reschedules future posts and leaves uncertain overdue native schedules untouched', async () => {
    const future = {
      ...scheduledPost('future'),
      scheduledAt: new Date(Date.now() + 60_000),
      origin: 'MANUAL',
    };
    const overdue = {
      ...scheduledPost('overdue'),
      telegramScheduledMessageIds: ['102'],
      scheduledAt: new Date(Date.now() - 60_000),
      origin: 'MANUAL',
    };
    const { rescheduler, publication, findManyInputs, mtproto } = harness({
      posts: [future, overdue],
    });
    const progress: string[] = [];
    const progressCounts: Array<[number, number]> = [];
    publication.publishManagedPost.mockImplementationOnce(
      (...args: unknown[]) => {
        const report = args[7] as (stage: string) => void;
        report('REMOVING_OLD_SCHEDULE');
        report('SCHEDULING_AGAIN');
        return Promise.resolve({ id: 'rescheduled' });
      },
    );
    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
      (item, current, total) => {
        progress.push(`${item.postId ?? 'sync'}:${item.stage}`);
        progressCounts.push([current, total]);
      },
    );
    expect(publication.publishManagedPost).toHaveBeenCalledWith(
      'workspace-1',
      'channel-1',
      'future',
      future.scheduledAt,
      'IMAGES_THEN_TEXT',
      'user-1',
      true,
      expect.any(Function),
    );
    const rescheduleQuery = findManyInputs[0] as {
      where: Record<string, unknown>;
    };
    expect(rescheduleQuery.where).toMatchObject({
      postBatchDelivery: { is: null },
      adSalePlacements: { none: {} },
      mutualPromotionDelivery: { is: null },
    });
    expect(publication.returnManagedPostToDraft).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      rescheduledCount: 1,
      returnedToDraftCount: 0,
      failedCount: 1,
    });
    expect(progress).toEqual(
      expect.arrayContaining([
        'sync:LOADING_LOCAL_SCHEDULE',
        'sync:LOADING_TELEGRAM_SCHEDULE',
        'future:REMOVING_OLD_SCHEDULE',
        'future:SCHEDULING_AGAIN',
        'future:RESCHEDULED',
        'overdue:FAILED',
      ]),
    );
    expect(result.alreadyPublishedCount).toBe(0);
    expect(mtproto.deleteScheduledPost).not.toHaveBeenCalled();
    expect(progressCounts).toContainEqual([0, 2]);
    expect(progressCounts).toContainEqual([1, 2]);
    expect(progressCounts).toContainEqual([2, 2]);
  });

  it('does not cancel or draft an overdue post when published history is incomplete', async () => {
    const { rescheduler, mtproto, publication } = harness({
      posts: [scheduledPost()],
    });
    mtproto.getManagedPostMessages.mockResolvedValue({
      published: [],
      scheduled: [],
      recentPublished: [],
      recentPublishedComplete: false,
    });
    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
    );
    expect(result.failedCount).toBe(1);
    expect(mtproto.deleteScheduledPost).not.toHaveBeenCalled();
    expect(publication.returnManagedPostToDraft).not.toHaveBeenCalled();
  });

  it('keeps an overdue post published when Telegram confirms a unique content identity', async () => {
    const overdue = {
      ...scheduledPost('overdue-published'),
      scheduledAt: new Date(Date.now() - 60_000),
      origin: 'MANUAL',
    };
    const { rescheduler, identity, mtproto, publication, updateInputs } =
      harness({
        posts: [overdue],
      });
    mtproto.getScheduledHistory.mockResolvedValue([]);
    mtproto.getManagedPostMessages.mockResolvedValue({
      published: [
        { id: '101', date: new Date(Date.now() - 30_000).toISOString() },
      ],
      recentPublished: [],
      recentPublishedComplete: true,
      scheduled: [],
    });

    identity.findPublishedIdentity.mockReturnValue({
      messageIds: ['501'],
      matchedMessage: { date: new Date().toISOString() },
    } as never);
    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
    );

    expect(result).toMatchObject({
      rescheduledCount: 0,
      returnedToDraftCount: 0,
      alreadyPublishedCount: 1,
      failedCount: 0,
    });
    expect(publication.returnManagedPostToDraft).not.toHaveBeenCalled();
    expect(updateInputs[0].data).toMatchObject({
      status: TelegramManagedPostStatus.PUBLISHED,
      telegramMessageIds: ['501'],
      telegramScheduledMessageIds: [],
    });
  });

  it('leaves an overdue post unchanged when its match belongs to another post', async () => {
    const overdue = {
      ...scheduledPost('overdue'),
      scheduledAt: new Date(Date.now() - 60_000),
      origin: 'MANUAL',
    };
    const {
      rescheduler,
      identity,
      prisma,
      mtproto,
      publication,
      updateInputs,
    } = harness({ posts: [overdue] });
    mtproto.getScheduledHistory.mockResolvedValue([]);
    identity.findPublishedIdentity.mockReturnValue({
      messageIds: ['501'],
      matchedMessage: { date: new Date().toISOString() },
    } as never);
    prisma.telegramManagedPost.findFirst.mockResolvedValue({ id: 'owner' });

    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
    );

    expect(result).toMatchObject({ alreadyPublishedCount: 0, failedCount: 1 });
    expect(publication.publishManagedPost).not.toHaveBeenCalled();
    expect(publication.returnManagedPostToDraft).not.toHaveBeenCalled();
    expect(updateInputs).toEqual([]);
  });

  it('preserves future local-scheduler posts without sending them through Telegram native scheduling', async () => {
    const local = {
      ...scheduledPost('local-future'),
      scheduleMode: 'LOCAL',
      scheduledAt: new Date(Date.now() + 60_000),
    };
    const { rescheduler, publication, mtproto } = harness({ posts: [local] });
    const progress: string[] = [];

    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
      (item) => progress.push(item.stage),
    );

    expect(mtproto.getScheduledHistory).not.toHaveBeenCalled();
    expect(publication.publishManagedPost).not.toHaveBeenCalled();
    expect(result.locallyScheduledCount).toBe(1);
    expect(progress).toContain('LOCAL_SCHEDULE_PRESERVED');
  });

  it('does not create a duplicate when a future post has no stored Telegram schedule IDs', async () => {
    const missingIds = {
      ...scheduledPost('missing-ids'),
      scheduledAt: new Date(Date.now() + 60_000),
      telegramScheduledMessageIds: [],
    };
    const { rescheduler, publication } = harness({ posts: [missingIds] });

    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
    );

    expect(publication.publishManagedPost).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      failedCount: 1,
      failedPostIds: ['missing-ids'],
    });
  });

  it('reports failed posts and continues processing the rest', async () => {
    const future = {
      ...scheduledPost('future'),
      scheduledAt: new Date(Date.now() + 60_000),
      origin: 'MANUAL',
    };
    const { rescheduler, publication } = harness({ posts: [future] });
    publication.publishManagedPost.mockRejectedValueOnce(
      new Error('Telegram unavailable'),
    );
    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
    );
    expect(result).toMatchObject({
      rescheduledCount: 0,
      failedCount: 1,
      failedPostIds: ['future'],
    });
  });

  it('continues with other senders when one Telegram scheduled queue is unavailable', async () => {
    const unavailableSenderPost = {
      ...scheduledPost('unavailable-sender'),
      sourceId: 'account-a',
      scheduledAt: new Date(Date.now() + 60_000),
      telegramScheduledMessageIds: ['201'],
    };
    const availableSenderPost = {
      ...scheduledPost('available-sender'),
      sourceId: 'account-b',
      scheduledAt: new Date(Date.now() + 120_000),
      telegramScheduledMessageIds: ['101'],
    };
    const { rescheduler, mtproto, publication, access } = harness({
      posts: [unavailableSenderPost, availableSenderPost],
    });
    access.connectedAccount.mockImplementation(
      async (_workspace, _channel, accountId) => ({
        id: accountId || 'reader',
        sessionEncrypted: accountId || 'reader',
      }),
    );
    access.accountCredentials.mockImplementation((account) => ({
      apiId: '1',
      apiHash: 'hash',
      session: account.id,
    }));
    mtproto.getScheduledHistory.mockRejectedValueOnce(
      new Error('Sender session unavailable'),
    );

    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
    );

    expect(mtproto.getScheduledHistory).toHaveBeenCalledTimes(3);
    expect(publication.publishManagedPost).toHaveBeenCalledWith(
      'workspace-1',
      'channel-1',
      'available-sender',
      availableSenderPost.scheduledAt,
      'IMAGES_THEN_TEXT',
      'user-1',
      true,
      expect.any(Function),
    );
    expect(result).toMatchObject({
      rescheduledCount: 1,
      failedCount: 1,
      failedPostIds: ['unavailable-sender'],
    });
  });

  it('does not mutate a native ID also owned by an excluded advertising post', async () => {
    const future = {
      ...scheduledPost(),
      scheduledAt: new Date(Date.now() + 120_000),
    };
    const { rescheduler, prisma, publication, mtproto } = harness({
      posts: [future],
    });
    prisma.telegramManagedPost.findMany
      .mockResolvedValueOnce([future])
      .mockResolvedValueOnce([{ ...future, id: 'protected-advertisement' }]);
    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
    );
    expect(result.failedPostIds).toEqual([future.id]);
    expect(publication.publishManagedPost).not.toHaveBeenCalled();
    expect(mtproto.deleteScheduledPost).not.toHaveBeenCalled();
    expect(prisma.telegramManagedPost.updateMany).not.toHaveBeenCalled();
  });

  it('blocks concurrent recovery before any Telegram write', async () => {
    const { rescheduler, prisma, publication } = harness({
      posts: [
        { ...scheduledPost(), scheduledAt: new Date(Date.now() + 60_000) },
      ],
    });
    prisma.telegramManagedPost.updateMany.mockResolvedValue({ count: 0 });
    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
    );
    expect(result.failedCount).toBe(1);
    expect(result.results?.[0].message).toContain('already being processed');
    expect(publication.publishManagedPost).not.toHaveBeenCalled();
  });

  it('does not draft an overdue post which is still in the sender queue', async () => {
    const { service, rescheduler, publication, updateInputs } = harness();
    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
    );
    expect(result.failedCount).toBe(1);
    expect(result.results?.[0].message).toContain('remains scheduled');
    expect(publication.publishManagedPost).not.toHaveBeenCalled();
    expect(updateInputs).toEqual([]);
  });

  it.each([
    TelegramManagedPostStatus.SCHEDULED,
    TelegramManagedPostStatus.FAILED,
  ])(
    'returns a confirmed missed native post in %s to drafts without a Telegram mutation',
    async (status) => {
      const post = {
        ...scheduledPost(),
        status,
        ...(status === 'FAILED'
          ? {
              lastError: 'NATIVE_SCHEDULE_MISSING',
              telegramRemoteStatus: TelegramManagedPostRemoteStatus.MISSING,
              telegramMessageIds: [],
              telegramMessageUrls: [],
            }
          : {}),
      };
      const {
        rescheduler,
        mtproto,
        updateInputs,
        publication,
        findManyInputs,
      } = harness({ posts: [post] });
      mtproto.getScheduledHistory.mockResolvedValue([]);
      const plan = await rescheduler.listChannelRescheduleCandidates(
        'user-1',
        'channel-1',
      );
      expect(findManyInputs[0]).toMatchObject({
        where: {
          workspaceId: post.workspaceId,
          telegramChannelId: post.telegramChannelId,
          OR: [
            { status: 'SCHEDULED' },
            {
              status: 'FAILED',
              lastError: 'NATIVE_SCHEDULE_MISSING',
              telegramRemoteStatus: 'MISSING',
            },
          ],
        },
      });
      const result = await rescheduler.rescheduleChannelScheduledPosts(
        'user-1',
        'channel-1',
        undefined,
        plan.postIds,
      );
      expect(result).toMatchObject({ returnedToDraftCount: 1, failedCount: 0 });
      expect(updateInputs).toHaveLength(1);
      expect(updateInputs[0]).toMatchObject({
        where: { id: post.id, workspaceId: post.workspaceId, status },
        data: {
          status: 'DRAFT',
          scheduledAt: null,
          telegramScheduledMessageIds: [],
          deliveryClaimOwner: null,
        },
      });
      expect(publication.publishManagedPost).not.toHaveBeenCalled();
      expect(mtproto.deleteScheduledPost).not.toHaveBeenCalled();
    },
  );

  it('keeps a recently due native post scheduled while Telegram may still publish it', async () => {
    const post = {
      ...scheduledPost(),
      scheduledAt: new Date(Date.now() - 60_000),
    };
    const { rescheduler, mtproto, updateInputs } = harness({ posts: [post] });
    mtproto.getScheduledHistory.mockResolvedValue([]);
    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
    );
    expect(result.results?.[0].message).toContain('15 minutes');
    expect(updateInputs).toEqual([]);
  });

  it('keeps a missed album actionable when history contains a possible published item', async () => {
    const post = {
      ...scheduledPost(),
      imageUrls: ['https://example.invalid/fixture.jpg'],
    };
    const { rescheduler, mtproto, updateInputs } = harness({ posts: [post] });
    mtproto.getScheduledHistory.mockResolvedValue([]);
    mtproto.getManagedPostMessages.mockResolvedValue({
      published: [],
      scheduled: [],
      recentPublishedComplete: true,
      recentPublished: [
        {
          id: '597',
          text: '',
          hasMedia: true,
          date: post.scheduledAt.toISOString(),
        },
      ],
    } as never);
    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
    );
    expect(result.results?.[0].message).toContain(
      'An album may already be published',
    );
    expect(updateInputs).toEqual([]);
  });

  it('keeps an uncertain native reschedule claimed so a repeat cannot blindly resend', async () => {
    const { rescheduler, prisma, publication } = harness({
      posts: [
        { ...scheduledPost(), scheduledAt: new Date(Date.now() + 60_000) },
      ],
    });
    publication.publishManagedPost.mockRejectedValue(
      new Error('connection lost'),
    );
    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
    );
    expect(result.results?.[0].message).toContain('outcome is uncertain');
    expect(prisma.telegramManagedPost.updateMany).toHaveBeenCalledTimes(1);
  });

  it('reports blocked original sender instead of treating another account queue as cancellation proof', async () => {
    const { rescheduler, mtproto, publication } = harness({
      posts: [
        { ...scheduledPost(), scheduledAt: new Date(Date.now() + 60_000) },
      ],
    });
    mtproto.getScheduledHistory.mockRejectedValue(
      new Error('AUTH_KEY_UNREGISTERED'),
    );
    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
    );
    expect(result.failedCount).toBe(1);
    expect(result.results?.[0].message).toContain('AUTH_KEY_UNREGISTERED');
    expect(publication.publishManagedPost).not.toHaveBeenCalled();
  });

  it('rechecks the native queue before restoring a subsequently missing future schedule', async () => {
    const { rescheduler, mtproto, publication } = harness({
      posts: [
        { ...scheduledPost(), scheduledAt: new Date(Date.now() + 60_000) },
      ],
    });
    expect(
      (await rescheduler.rescheduleChannelScheduledPosts('user-1', 'channel-1'))
        .rescheduledCount,
    ).toBe(1);
    mtproto.getScheduledHistory.mockResolvedValue([]);
    expect(
      (await rescheduler.rescheduleChannelScheduledPosts('user-1', 'channel-1'))
        .rescheduledCount,
    ).toBe(1);
    expect(publication.publishManagedPost).toHaveBeenCalledTimes(2);
    expect(mtproto.getScheduledHistory).toHaveBeenCalledTimes(2);
  });

  it('recreates an exactly confirmed native schedule instead of reporting it as preserved', async () => {
    const future = {
      ...scheduledPost(),
      scheduledAt: new Date(Date.now() + 120_000),
      imageUrls: ['https://images.example.invalid/expired-original.jpg'],
    };
    const { rescheduler, mtproto, publication } = harness({ posts: [future] });
    mtproto.getScheduledHistory.mockResolvedValue([
      {
        id: '101',
        date: future.scheduledAt.toISOString(),
        text: future.text,
        hasMedia: true,
      },
    ] as never);
    publication.publishManagedPost.mockImplementation(async () => {
      expect(rescheduleContext.getStore()?.replacementFor).toBe(future.id);
      expect(
        rescheduleContext.getStore()?.confirmedMissingScheduleFor,
      ).toBeUndefined();
      return { id: future.id };
    });
    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
    );
    expect(result).toMatchObject({
      nativelyScheduledCount: 0,
      rescheduledCount: 1,
      failedCount: 0,
    });
    expect(result.results?.[0].stage).toBe('RESCHEDULED');
    expect(publication.publishManagedPost).toHaveBeenCalledTimes(1);
    expect(mtproto.getManagedPostMessages).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'pins the alternate publisher only when the exact Telegram schedule date matches (%s)',
    async (matchesDate) => {
      const post = {
        ...scheduledPost(),
        scheduledAt: new Date(Date.now() + 120_000),
      };
      const {
        access,
        mtproto,
        publication,
        recoveryPublisherIds,
        rescheduler,
      } = harness({ posts: [post] });
      recoveryPublisherIds.mockResolvedValue(['alternate']);
      access.connectedAccount
        .mockResolvedValueOnce({ id: 'alternate' })
        .mockRejectedValue(new Error('Original account unavailable'));
      mtproto.getScheduledHistory.mockResolvedValue([
        {
          id: '101',
          text: post.text,
          hasMedia: false,
          date: new Date(
            post.scheduledAt.getTime() + (matchesDate ? 0 : 60_000),
          ).toISOString(),
        },
      ]);
      publication.publishManagedPost.mockImplementation(async () => {
        expect(rescheduleContext.getStore()?.verifiedReplacementSourceId).toBe(
          matchesDate ? 'alternate' : undefined,
        );
        return { id: post.id };
      });
      const result = await rescheduler.rescheduleChannelScheduledPosts(
        'user-1',
        'channel-1',
      );
      expect(result.rescheduledCount).toBe(Number(matchesDate));
      expect(result.failedCount).toBe(Number(!matchesDate));
      expect(publication.publishManagedPost).toHaveBeenCalledTimes(
        Number(matchesDate),
      );
    },
  );

  it('releases the claim when source selection rejects before Telegram can change', async () => {
    const post = {
      ...scheduledPost(),
      scheduledAt: new Date(Date.now() + 120_000),
    };
    const { publication, prisma, rescheduler } = harness({ posts: [post] });
    publication.publishManagedPost.mockRejectedValue(
      telegramPostsBadRequest(
        'TELEGRAM_POST_PUBLISH_SOURCE_UNAVAILABLE',
        'No connected source has posting permission',
      ),
    );
    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
    );
    expect(result.results?.[0].message).toBe(
      'No connected source has posting permission',
    );
    expect(prisma.telegramManagedPost.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: { deliveryClaimOwner: null, deliveryClaimExpiresAt: null },
      }),
    );
  });

  it('reschedules an existing native message whose remote date differs from the planned instant', async () => {
    const future = {
      ...scheduledPost(),
      scheduledAt: new Date(Date.now() + 120_000),
    };
    const { rescheduler, mtproto, publication } = harness({ posts: [future] });
    mtproto.getScheduledHistory.mockResolvedValue([
      {
        id: '101',
        date: new Date(future.scheduledAt.getTime() + 60_000).toISOString(),
        text: future.text,
        hasMedia: false,
      },
    ] as never);
    publication.publishManagedPost.mockImplementation(async () => {
      expect(
        rescheduleContext.getStore()?.confirmedMissingScheduleFor,
      ).toBeUndefined();
      return { id: 'rescheduled' };
    });
    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
    );
    expect(result).toMatchObject({
      nativelyScheduledCount: 0,
      rescheduledCount: 1,
    });
    expect(publication.publishManagedPost).toHaveBeenCalledTimes(1);
  });

  it('does not preserve a partially remaining native schedule even when surviving dates match', async () => {
    const future = {
      ...scheduledPost(),
      scheduledAt: new Date(Date.now() + 120_000),
      telegramScheduledMessageIds: ['101', '103'],
    };
    const { rescheduler, mtproto, publication } = harness({ posts: [future] });
    mtproto.getScheduledHistory.mockResolvedValue([
      {
        id: '101',
        date: future.scheduledAt.toISOString(),
        text: future.text,
        hasMedia: true,
      },
    ] as never);
    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
    );
    expect(result).toMatchObject({ nativelyScheduledCount: 0, failedCount: 1 });
    expect(result.results?.[0].message).toContain('complete post content');
    expect(publication.publishManagedPost).not.toHaveBeenCalled();
  });

  it('restores a missing future native schedule after one full original queue read', async () => {
    const future = {
      ...scheduledPost(),
      scheduledAt: new Date(Date.now() + 120_000),
    };
    const { rescheduler, mtproto, publication, prisma } = harness({
      posts: [future],
    });
    mtproto.getScheduledHistory.mockResolvedValue([]);
    publication.publishManagedPost.mockImplementation(async () => {
      expect(rescheduleContext.getStore()?.confirmedMissingScheduleFor).toBe(
        future.id,
      );
      return { id: 'rescheduled' };
    });
    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
    );
    expect(result).toMatchObject({ rescheduledCount: 1, failedCount: 0 });
    expect(mtproto.getScheduledHistory).toHaveBeenCalledTimes(1);
    expect(mtproto.getScheduledMessagesByIds).not.toHaveBeenCalled();
    expect(mtproto.getManagedPostMessages).toHaveBeenCalledTimes(1);
    expect(prisma.telegramManagedPostSendOperation.count).toHaveBeenCalledWith({
      where: {
        postId: future.id,
        workspaceId: 'workspace-1',
        channelId: 'channel-1',
      },
    });
    expect(publication.publishManagedPost).toHaveBeenCalledTimes(1);
  });

  it('blocks an early Send Now publication regardless of its original future schedule', async () => {
    const future = {
      ...scheduledPost(),
      scheduledAt: new Date(Date.now() + 10 * 86_400_000),
    };
    const { rescheduler, mtproto, publication } = harness({ posts: [future] });
    mtproto.getScheduledHistory.mockResolvedValue([]);
    mtproto.getManagedPostMessages.mockResolvedValue({
      published: [],
      scheduled: [],
      recentPublishedComplete: true,
      recentPublished: [
        {
          id: '999',
          text: 'Body',
          hasMedia: false,
          date: new Date().toISOString(),
        },
      ],
    } as never);
    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
    );
    expect(result.results?.[0].message).toContain('already published');
    expect(publication.publishManagedPost).not.toHaveBeenCalled();
  });

  it('blocks early published template content containing literal underscore placeholders', async () => {
    const future = {
      ...scheduledPost(),
      scheduledAt: new Date(Date.now() + 120_000),
      text: '**Invoice** №___: [details](https://example.com/invoice)',
    };
    const { rescheduler, mtproto, publication, identity } = harness({
      posts: [future],
    });
    identity.normalizedPlainText = normalizeManagedPostMarkup;
    mtproto.getScheduledHistory.mockResolvedValue([]);
    mtproto.getManagedPostMessages.mockResolvedValue({
      published: [],
      scheduled: [],
      recentPublishedComplete: true,
      recentPublished: [
        {
          id: '999',
          text: 'Invoice №___: details',
          hasMedia: false,
          date: new Date().toISOString(),
        },
      ],
    } as never);
    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
    );
    expect(result.results?.[0].message).toContain('already published');
    expect(publication.publishManagedPost).not.toHaveBeenCalled();
  });

  it('blocks a missing future schedule when published history hits its bounded cap', async () => {
    const future = {
      ...scheduledPost(),
      scheduledAt: new Date(Date.now() + 120_000),
    };
    const { rescheduler, mtproto, publication } = harness({ posts: [future] });
    mtproto.getScheduledHistory.mockResolvedValue([]);
    mtproto.getManagedPostMessages.mockResolvedValue({
      published: [],
      scheduled: [],
      recentPublished: [],
      recentPublishedComplete: false,
    } as never);
    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
    );
    expect(result.results?.[0].message).toContain('history is incomplete');
    expect(publication.publishManagedPost).not.toHaveBeenCalled();
  });

  it('rejects both candidates that reference the same sender queue ID', async () => {
    const future = {
      ...scheduledPost('first'),
      scheduledAt: new Date(Date.now() + 120_000),
    };
    const second = { ...future, id: 'second' };
    const { rescheduler, publication, prisma } = harness({
      posts: [future, second],
    });
    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
    );
    expect(result.failedCount).toBe(2);
    expect(
      result.results?.every((item) => item.message?.includes('overlap')),
    ).toBe(true);
    expect(publication.publishManagedPost).not.toHaveBeenCalled();
    expect(prisma.telegramManagedPost.updateMany).not.toHaveBeenCalled();
  });

  it('rejects shared channel schedule IDs even when candidates name different publishing accounts', async () => {
    const future = {
      ...scheduledPost('source-a'),
      sourceId: 'account-a',
      scheduledAt: new Date(Date.now() + 120_000),
    };
    const second = { ...future, id: 'source-b', sourceId: 'account-b' };
    const { rescheduler, publication, prisma } = harness({
      posts: [future, second],
    });
    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
    );
    expect(result.failedCount).toBe(2);
    expect(
      result.results?.every((item) => item.message?.includes('overlap')),
    ).toBe(true);
    expect(publication.publishManagedPost).not.toHaveBeenCalled();
    expect(prisma.telegramManagedPost.updateMany).not.toHaveBeenCalled();
  });

  it('does not use a default account queue to prove absence for a missing original sender', async () => {
    const future = {
      ...scheduledPost(),
      sourceId: null as unknown as string,
      scheduledAt: new Date(Date.now() + 120_000),
    };
    const { rescheduler, mtproto, publication } = harness({ posts: [future] });
    mtproto.getScheduledHistory.mockResolvedValue([]);
    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
    );
    expect(result.results?.[0].message).toContain('Original sender');
    expect(publication.publishManagedPost).not.toHaveBeenCalled();
  });

  it('blocks partial native schedules without replacing or cancelling their surviving parts', async () => {
    const future = {
      ...scheduledPost(),
      scheduledAt: new Date(Date.now() + 120_000),
      telegramScheduledMessageIds: ['101', '103'],
    };
    const { rescheduler, publication, mtproto } = harness({ posts: [future] });
    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
    );
    expect(result.results?.[0].message).toContain('complete post content');
    expect(publication.publishManagedPost).not.toHaveBeenCalled();
    expect(mtproto.deleteScheduledPost).not.toHaveBeenCalled();
  });

  it('blocks orphan matching scheduled content under new Telegram IDs', async () => {
    const future = {
      ...scheduledPost(),
      scheduledAt: new Date(Date.now() + 120_000),
    };
    const { rescheduler, mtproto, publication } = harness({ posts: [future] });
    mtproto.getScheduledHistory.mockResolvedValue([
      { id: '999', text: ' Body ' },
    ] as never);
    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
    );
    expect(result.results?.[0].message).toContain('matching unlinked');
    expect(publication.publishManagedPost).not.toHaveBeenCalled();
  });

  it.each(['journal', 'published-id', 'attempt'])(
    'blocks missing schedule recovery with %s delivery evidence',
    async (evidence) => {
      const future = {
        ...scheduledPost(),
        scheduledAt: new Date(Date.now() + 120_000),
        ...(evidence === 'published-id' ? { telegramMessageIds: ['999'] } : {}),
        ...(evidence === 'attempt' ? { deliveryAttemptCount: 1 } : {}),
      };
      const { rescheduler, mtproto, publication, prisma } = harness({
        posts: [future],
      });
      mtproto.getScheduledHistory.mockResolvedValue([]);
      if (evidence === 'journal')
        prisma.telegramManagedPostSendOperation.count.mockResolvedValue(1);
      const result = await rescheduler.rescheduleChannelScheduledPosts(
        'user-1',
        'channel-1',
      );
      expect(result.results?.[0].message).toContain('delivery evidence');
      expect(publication.publishManagedPost).not.toHaveBeenCalled();
    },
  );

  it('does not turn a future schedule into an immediate send when admission crosses its deadline', async () => {
    jest.useFakeTimers();
    try {
      const future = {
        ...scheduledPost(),
        scheduledAt: new Date(Date.now() + 1_000),
      };
      const { rescheduler, mtproto, publication, prisma } = harness({
        posts: [future],
      });
      mtproto.getScheduledHistory.mockResolvedValue([]);
      prisma.telegramManagedPostSendOperation.count.mockImplementation(
        async () => {
          jest.setSystemTime(Date.now() + 2_000);
          return 0;
        },
      );
      const result = await rescheduler.rescheduleChannelScheduledPosts(
        'user-1',
        'channel-1',
      );
      expect(result.results?.[0].message).toContain('deadline passed');
      expect(publication.publishManagedPost).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps a failed recovery visible when its publisher changed the post to FAILED before retry', async () => {
    const future = {
      ...scheduledPost(),
      scheduledAt: new Date(Date.now() + 120_000),
    };
    const { rescheduler, prisma, publication } = harness({ posts: [future] });
    publication.publishManagedPost.mockImplementation(async () => {
      prisma.telegramManagedPost.findMany.mockResolvedValue([]);
      throw new Error('Telegram scheduling failed after native cancellation');
    });
    const initial = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
      undefined,
      [future.id],
    );
    expect(initial.failedPostIds).toEqual([future.id]);
    const retry = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
      undefined,
      initial.failedPostIds,
    );
    expect(retry).toMatchObject({
      failedCount: 1,
      failedPostIds: [future.id],
      rescheduledCount: 0,
    });
    expect(retry.results).toEqual([
      {
        postId: future.id,
        stage: 'FAILED',
        message:
          'Post is no longer eligible for scheduled recovery; refresh and recover its current status.',
      },
    ]);
    expect(publication.publishManagedPost).toHaveBeenCalledTimes(1);
  });

  it('processes eligible requested IDs while reporting ineligible IDs once without exposing foreign post data', async () => {
    const future = {
      ...scheduledPost(),
      scheduledAt: new Date(Date.now() + 120_000),
    };
    const { rescheduler, publication, findManyInputs } = harness({
      posts: [future],
    });
    const progress = jest.fn();
    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
      progress,
      [future.id, 'not-in-this-workspace', future.id, 'not-in-this-workspace'],
    );
    expect((findManyInputs[0] as { where: { id: unknown } }).where.id).toEqual({
      in: [future.id, 'not-in-this-workspace'],
    });
    expect(result).toMatchObject({
      rescheduledCount: 1,
      failedCount: 1,
      failedPostIds: ['not-in-this-workspace'],
    });
    expect(
      result.results?.find((item) => item.postId === 'not-in-this-workspace'),
    ).toEqual({
      postId: 'not-in-this-workspace',
      stage: 'FAILED',
      message:
        'Post is no longer eligible for scheduled recovery; refresh and recover its current status.',
    });
    expect(publication.publishManagedPost).toHaveBeenCalledTimes(1);
    expect(progress).toHaveBeenCalledWith(
      expect.objectContaining({ postId: future.id, stage: 'RESCHEDULED' }),
      2,
      2,
    );
  });

  it('retains completed publication and draft outcomes when retrying a disconnected stream', async () => {
    const { rescheduler, prisma, publication } = harness({ posts: [] });
    prisma.telegramManagedPost.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'published',
          status: 'PUBLISHED',
          telegramMessageIds: ['900'],
          telegramIdVerificationStatus: 'VERIFIED',
        },
        {
          id: 'draft',
          status: 'DRAFT',
          telegramMessageIds: [],
          telegramIdVerificationStatus: 'UNKNOWN',
        },
      ]);
    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
      undefined,
      ['published', 'draft', 'unknown'],
    );
    expect(result).toMatchObject({
      alreadyPublishedCount: 1,
      returnedToDraftCount: 1,
      failedCount: 1,
      failedPostIds: ['unknown'],
    });
    expect(
      result.results?.map(({ postId, stage }) => ({ postId, stage })),
    ).toEqual([
      { postId: 'published', stage: 'ALREADY_PUBLISHED' },
      { postId: 'draft', stage: 'DRAFTED' },
      { postId: 'unknown', stage: 'FAILED' },
    ]);
    expect(prisma.telegramManagedPost.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'workspace-1',
          telegramChannelId: 'channel-1',
          postBatchDelivery: { is: null },
          adSalePlacements: { none: {} },
          mutualPromotionDelivery: { is: null },
        }),
        select: {
          id: true,
          status: true,
          telegramMessageIds: true,
          telegramIdVerificationStatus: true,
        },
      }),
    );
    expect(publication.publishManagedPost).not.toHaveBeenCalled();
  });

  it('keeps unverified published statuses actionable rather than claiming confirmed delivery', async () => {
    const { rescheduler, prisma } = harness({ posts: [] });
    prisma.telegramManagedPost.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'unverified',
          status: 'PUBLISHED',
          telegramMessageIds: [],
          telegramIdVerificationStatus: 'UNKNOWN',
        },
      ]);
    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
      undefined,
      ['unverified'],
    );
    expect(result).toMatchObject({
      alreadyPublishedCount: 0,
      failedCount: 1,
      failedPostIds: ['unverified'],
    });
  });

  it('does not invent missing-ID errors for the default current scheduled plan', async () => {
    const { rescheduler } = harness({ posts: [] });
    const result = await rescheduler.rescheduleChannelScheduledPosts(
      'user-1',
      'channel-1',
    );
    expect(result).toMatchObject({
      failedCount: 0,
      failedPostIds: [],
      results: [],
    });
  });

  it('makes no storage or Telegram mutation for an empty selection', async () => {
    const { service, prisma, remoteSync, cancellation } = harness();
    expect(
      await service.resetChannelScheduledPosts('user-1', 'channel-1', []),
    ).toMatchObject({
      postsReturnedToDraftCount: 0,
      remoteScheduledDeletedCount: 0,
      results: [],
    });
    expect(prisma.telegramManagedPost.findMany).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(remoteSync.syncManagedPosts).not.toHaveBeenCalled();
    expect(cancellation.cancelScheduledManagedPost).not.toHaveBeenCalled();
  });

  it('only cancels selected native IDs and uses CAS for selected local work', async () => {
    const native = {
      ...scheduledPost(),
      remoteImportKey: null,
      telegramMessageIds: [],
      telegramMessageUrls: [],
    };
    const local = {
      ...scheduledPost('local'),
      scheduleMode: 'LOCAL',
      remoteImportKey: null,
      telegramRemoteStatus: TelegramManagedPostRemoteStatus.NONE,
      telegramScheduledMessageIds: [],
      telegramMessageIds: [],
    };
    const { service, cancellation, updateInputs, remoteSync } = harness({
      posts: [native, local],
    });
    const result = await service.resetChannelScheduledPosts(
      'user-1',
      'channel-1',
      ['post-1', 'local', 'foreign'],
    );
    expect(cancellation.cancelScheduledManagedPost).toHaveBeenCalledTimes(1);
    expect(cancellation.cancelScheduledManagedPost).toHaveBeenCalledWith(
      'workspace-1',
      expect.objectContaining({
        telegramScheduledMessageIds: ['101'],
      }),
    );
    expect(updateInputs[0].where).toMatchObject({
      id: 'post-1',
      deliveryClaimOwner: 'native-cancel-acked:fixture',
    });
    expect(updateInputs[1].where).toMatchObject({
      id: 'local',
      deliveryClaimOwner: null,
      updatedAt: local.updatedAt,
    });
    expect(result.results.map(({ status }) => status)).toEqual([
      'DRAFTED',
      'DRAFTED',
      'SKIPPED',
    ]);
    expect(remoteSync.syncManagedPosts).not.toHaveBeenCalled();
  });

  it('reports a denied remote cancellation without a draft write', async () => {
    const native = {
      ...scheduledPost(),
      remoteImportKey: null,
      telegramMessageIds: [],
    };
    const { service, cancellation, prisma } = harness({ posts: [native] });
    cancellation.cancelScheduledManagedPost.mockRejectedValue(
      new Error('ACK lost'),
    );
    const result = await service.resetChannelScheduledPosts(
      'user-1',
      'channel-1',
      ['post-1'],
    );
    expect(result.results[0]).toMatchObject({
      status: 'FAILED',
      reason: 'ACK lost',
      remoteDeletedCount: 0,
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('does not cancel a target when a scheduled post links to it', async () => {
    const target = {
      ...scheduledPost('target'),
      remoteImportKey: null,
      telegramMessageIds: [],
    };
    const source = {
      ...scheduledPost('source'),
      text: '[target](tg-post:target)',
      remoteImportKey: null,
      telegramMessageIds: [],
    };
    const { service, cancellation, prisma } = harness({
      posts: [target, source],
    });
    const result = await service.resetChannelScheduledPosts(
      'user-1',
      'channel-1',
      ['target'],
    );
    expect(result.results[0]).toMatchObject({
      status: 'SKIPPED',
      reason: expect.stringContaining('source'),
    });
    expect(cancellation.cancelScheduledManagedPost).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('does not cancel the selected target if cancelling its dependent fails', async () => {
    const target = {
      ...scheduledPost('target'),
      remoteImportKey: null,
      telegramMessageIds: [],
    };
    const source = {
      ...scheduledPost('source'),
      text: '[target](tg-post:target)',
      remoteImportKey: null,
      telegramMessageIds: [],
    };
    const { service, cancellation, prisma } = harness({
      posts: [target, source],
    });
    cancellation.cancelScheduledManagedPost.mockRejectedValue(
      new Error('source cancellation failed'),
    );
    const result = await service.resetChannelScheduledPosts(
      'user-1',
      'channel-1',
      ['target', 'source'],
    );
    expect(result.results.map((item) => item.postId)).toEqual([
      'source',
      'target',
    ]);
    expect(cancellation.cancelScheduledManagedPost).toHaveBeenCalledTimes(1);
    expect(cancellation.cancelScheduledManagedPost).toHaveBeenCalledWith(
      'workspace-1',
      expect.objectContaining({ id: 'source' }),
    );
    expect(result.results[1].reason).toContain('source');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    ['target', 'source'],
    ['source', 'target'],
  ])(
    'returns the dependent before its target for selection %s, %s',
    async (first, second) => {
      const target = {
        ...scheduledPost('target'),
        remoteImportKey: null,
        telegramMessageIds: [],
      };
      const source = {
        ...scheduledPost('source'),
        text: '[target](tg-post:target)',
        remoteImportKey: null,
        telegramMessageIds: [],
      };
      const posts = [target, source];
      const { service, cancellation, prisma, tx } = harness({ posts });
      prisma.telegramManagedPost.findMany.mockImplementation(
        async ({ where }: any) => {
          if (where.text?.contains)
            return posts.filter(
              (post) =>
                post.status === 'SCHEDULED' &&
                post.id !== where.id?.not &&
                post.text.includes(where.text.contains),
            );
          if (where.OR?.some((part: any) => part.text))
            return posts.filter(
              (post) =>
                post.status === 'SCHEDULED' && post.text.includes('tg-post:'),
            );
          return posts.filter((post) => where.id?.in?.includes(post.id));
        },
      );
      tx.telegramManagedPost.updateMany.mockImplementation(
        async ({ where }: any) => {
          posts.find((post) => post.id === where.id)!.status =
            TelegramManagedPostStatus.DRAFT;
          return { count: 1 };
        },
      );
      const result = await service.resetChannelScheduledPosts(
        'user-1',
        'channel-1',
        [first, second],
      );
      expect(result.results.map((item) => [item.postId, item.status])).toEqual([
        ['source', 'DRAFTED'],
        ['target', 'DRAFTED'],
      ]);
      expect(
        cancellation.cancelScheduledManagedPost.mock.calls.map(
          (call) => call[1].id,
        ),
      ).toEqual(['source', 'target']);
    },
  );

  it('rechecks when a dependent is scheduled after the channel snapshot', async () => {
    const target = {
      ...scheduledPost('target'),
      remoteImportKey: null,
      telegramMessageIds: [],
    };
    const source = {
      ...scheduledPost('source'),
      text: '[target](tg-post:target)',
    };
    const { service, cancellation, prisma } = harness({ posts: [target] });
    prisma.telegramManagedPost.findMany.mockImplementation(
      async ({ where }: any) => {
        if (where.text?.contains) return [source];
        if (where.OR?.some((part: any) => part.text)) return [];
        return [target];
      },
    );
    const result = await service.resetChannelScheduledPosts(
      'user-1',
      'channel-1',
      ['target'],
    );
    expect(result.results[0].reason).toContain('source');
    expect(cancellation.cancelScheduledManagedPost).not.toHaveBeenCalled();
  });

  it('returns to draft and names a dependent appearing after native cancellation', async () => {
    const target = {
      ...scheduledPost('target'),
      remoteImportKey: null,
      telegramMessageIds: [],
    };
    const source = {
      ...scheduledPost('source'),
      text: '[target](tg-post:target)',
    };
    const { service, cancellation, prisma, tx } = harness({ posts: [target] });
    let checks = 0;
    prisma.telegramManagedPost.findMany.mockImplementation(
      async ({ where }: any) => {
        if (where.text?.contains) return ++checks === 1 ? [] : [source];
        if (where.OR?.some((part: any) => part.text)) return [];
        return [target];
      },
    );
    const result = await service.resetChannelScheduledPosts(
      'user-1',
      'channel-1',
      ['target'],
    );
    expect(result.results[0]).toMatchObject({
      status: 'DRAFTED',
      remoteDeletedCount: 1,
      reason: expect.stringContaining('source'),
    });
    expect(cancellation.cancelScheduledManagedPost).toHaveBeenCalledTimes(1);
    expect(tx.telegramManagedPost.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'DRAFT' }),
      }),
    );
  });

  it('still returns to draft when the post-cancellation dependency read fails', async () => {
    const target = {
      ...scheduledPost('target'),
      remoteImportKey: null,
      telegramMessageIds: [],
    };
    const { service, prisma, tx } = harness({ posts: [target] });
    let checks = 0;
    prisma.telegramManagedPost.findMany.mockImplementation(
      async ({ where }: any) => {
        if (where.text?.contains && ++checks === 2)
          throw new Error('private database detail');
        if (where.text?.contains || where.OR?.some((part: any) => part.text))
          return [];
        return [target];
      },
    );
    const result = await service.resetChannelScheduledPosts(
      'user-1',
      'channel-1',
      ['target'],
    );
    expect(result.results[0]).toMatchObject({
      status: 'DRAFTED',
      reason: 'Could not check scheduled dependants.',
    });
    expect(tx.telegramManagedPost.updateMany).toHaveBeenCalled();
  });
});
