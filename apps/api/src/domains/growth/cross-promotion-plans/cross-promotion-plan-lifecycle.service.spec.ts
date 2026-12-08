import { CrossPromotionPlanLifecycleService } from './cross-promotion-plan-lifecycle.service';
import * as scheduledTaskWakeNotifier from '../../../common/scheduled-task-wake-notifier';

const duePlan = {
  id: 'plan-1',
  workspaceId: 'workspace-1',
  status: 'SCHEDULED',
  updatedAt: new Date('2026-09-15T09:00:00.000Z'),
  nextDueAt: new Date('2026-09-16T10:00:00.000Z'),
  publicationPost: {
    title: 'Mutual promotion',
    text: 'Post',
    imageUrls: [],
    buttonRows: [],
    publisherPlacements: [
      {
        telegramChannelId: 'channel-1',
        scheduledAt: '2026-09-15T10:00:00.000Z',
        deleteAt: '2026-09-16T10:00:00.000Z',
      },
    ],
  },
  placementPostIds: [
    { telegramChannelId: 'channel-1', managedPostId: 'post-1' },
  ],
};

describe('CrossPromotionPlanLifecycleService', () => {
  afterEach(() => jest.restoreAllMocks());

  it('signals the scheduler after lifecycle work so an external caller can rearm it', async () => {
    const notify = jest.spyOn(
      scheduledTaskWakeNotifier,
      'notifyScheduledTaskDueWorkChanged',
    );
    const prisma = {
      crossPromotionLifecycleDeletion: { findMany: jest.fn().mockResolvedValue([]) },
      crossPromotionPlan: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    const service = new CrossPromotionPlanLifecycleService(
      prisma as never,
      { deletePublishedManagedPosts: jest.fn() } as never,
      { sendPublicationConfirmation: jest.fn() } as never,
    );

    await expect(service.processDueActions()).resolves.toEqual({
      considered: 0,
      processed: 0,
      completed: 0,
      retried: 0,
    });

    expect(notify).toHaveBeenCalledWith('mutual_promotion.lifecycle');
  });

  it('never deletes a published own-channel post configured with no auto-delete', async () => {
    const plan = {
      ...duePlan,
      status: 'ACTIVE',
      publicationPost: {
        ...duePlan.publicationPost,
        publisherPlacements: [
          {
            telegramChannelId: 'channel-1',
            scheduledAt: '2026-09-21T15:10:00.000Z',
            deleteAt: null,
          },
        ],
      },
    };
    const prisma = {
      crossPromotionLifecycleDeletion: { findMany: jest.fn().mockResolvedValue([]) },
      crossPromotionPlan: {
        findMany: jest.fn().mockResolvedValue([plan]),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      telegramManagedPost: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'post-1',
            status: 'PUBLISHED',
            telegramRemoteStatus: 'PUBLISHED',
          },
        ]),
      },
    };
    const remoteDeletion = { deletePublishedManagedPosts: jest.fn() };
    const service = new CrossPromotionPlanLifecycleService(
      prisma as never,
      remoteDeletion as never,
      { sendPublicationConfirmation: jest.fn() } as never,
    );

    await expect(
      service.processDueActions(new Date('2026-09-21T16:50:00.000Z')),
    ).resolves.toMatchObject({ completed: 0 });
    expect(remoteDeletion.deletePublishedManagedPosts).not.toHaveBeenCalled();
    expect(prisma.crossPromotionPlan.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        id: 'plan-1',
        workspaceId: 'workspace-1',
        updatedAt: expect.any(Date),
      }),
      data: expect.objectContaining({
        status: 'ACTIVE',
        nextDueAt: null,
        lastError: null,
      }),
    });
  });

  it('deletes a due Telegram post and completes its plan', async () => {
    const prisma = {
      crossPromotionLifecycleDeletion: { findMany: jest.fn().mockResolvedValue([]) },
      crossPromotionPlan: {
        findMany: jest.fn().mockResolvedValue([duePlan]),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      telegramManagedPost: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'post-1',
            status: 'PUBLISHED',
            telegramRemoteStatus: 'PUBLISHED',
            telegramChannelId: 'channel-1',
            scheduledAt: null,
            publishedAt: new Date('2026-09-15T10:00:00.000Z'),
            telegramMessageIds: ['301'],
            telegramMessageUrls: [],
          },
        ]),
      },
    };
    const remoteDeletion = {
      deletePublishedManagedPosts: jest.fn().mockResolvedValue({
        failed: 0,
        results: [{ postId: 'post-1', success: true }],
      }),
    };
    const service = new CrossPromotionPlanLifecycleService(
      prisma as never,
      remoteDeletion as never,
      { sendPublicationConfirmation: jest.fn() } as never,
    );

    await expect(
      service.processDueActions(new Date('2026-09-16T10:00:00.000Z')),
    ).resolves.toMatchObject({ completed: 1, retried: 0 });
    expect(remoteDeletion.deletePublishedManagedPosts).toHaveBeenCalledWith({
      workspaceId: 'workspace-1',
      managedPostIds: ['post-1'],
      exactNativeSchedules: true,
      beforeRemoteMutation: expect.any(Function),
    });
    expect(prisma.crossPromotionPlan.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        id: 'plan-1',
        workspaceId: 'workspace-1',
        updatedAt: expect.any(Date),
      }),
      data: expect.objectContaining({
        status: 'COMPLETED',
        nextDueAt: null,
        trackingEndsAt: new Date('2026-09-16T10:00:00.000Z'),
        lastError: null,
      }),
    });
  });

  it('keeps a failed Telegram deletion visible and retries it', async () => {
    const now = new Date('2026-09-16T10:00:00.000Z');
    const prisma = {
      crossPromotionLifecycleDeletion: { findMany: jest.fn().mockResolvedValue([]) },
      crossPromotionPlan: {
        findMany: jest.fn().mockResolvedValue([duePlan]),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      telegramManagedPost: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'post-1',
            status: 'PUBLISHED',
            telegramRemoteStatus: 'PUBLISHED',
            telegramChannelId: 'channel-1',
            scheduledAt: null,
            publishedAt: new Date('2026-09-15T10:00:00.000Z'),
            telegramMessageIds: ['301'],
            telegramMessageUrls: [],
          },
        ]),
      },
    };
    const remoteDeletion = {
      deletePublishedManagedPosts: jest.fn().mockResolvedValue({
        failed: 1,
        results: [
          { postId: 'post-1', success: false, error: 'Telegram unavailable' },
        ],
      }),
    };
    const service = new CrossPromotionPlanLifecycleService(
      prisma as never,
      remoteDeletion as never,
      { sendPublicationConfirmation: jest.fn() } as never,
    );

    await expect(service.processDueActions(now)).resolves.toMatchObject({
      completed: 0,
      retried: 1,
    });
    expect(prisma.crossPromotionPlan.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        id: 'plan-1',
        workspaceId: 'workspace-1',
        updatedAt: expect.any(Date),
      }),
      data: expect.objectContaining({
        status: 'ACTIVE',
        nextDueAt: new Date(now.getTime() + 60_000),
        lastError: 'Telegram unavailable',
      }),
    });
  });

  it('marks a plan active once a placement post is published before deletion is due', async () => {
    const plan = {
      ...duePlan,
      nextDueAt: new Date('2026-09-15T10:00:00.000Z'),
    };
    const prisma = {
      crossPromotionLifecycleDeletion: { findMany: jest.fn().mockResolvedValue([]) },
      crossPromotionPlan: {
        findMany: jest.fn().mockResolvedValue([plan]),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      telegramManagedPost: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ id: 'post-1', status: 'PUBLISHED' }]),
      },
    };
    const service = new CrossPromotionPlanLifecycleService(
      prisma as never,
      { deletePublishedManagedPosts: jest.fn() } as never,
      { sendPublicationConfirmation: jest.fn() } as never,
    );

    await service.processDueActions(new Date('2026-09-15T10:01:00.000Z'));

    expect(prisma.crossPromotionPlan.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        id: 'plan-1',
        workspaceId: 'workspace-1',
        updatedAt: expect.any(Date),
      }),
      data: expect.objectContaining({
        status: 'ACTIVE',
        nextDueAt: new Date('2026-09-16T10:00:00.000Z'),
        lastError: null,
      }),
    });
  });

  it('keeps a native scheduled plan due until Telegram identity confirmation', async () => {
    const now = new Date('2026-09-15T10:01:00.000Z');
    const plan = {
      ...duePlan,
      nextDueAt: new Date('2026-09-15T10:00:00.000Z'),
    };
    const prisma = {
      crossPromotionLifecycleDeletion: { findMany: jest.fn().mockResolvedValue([]) },
      crossPromotionPlan: {
        findMany: jest.fn().mockResolvedValue([plan]),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      telegramManagedPost: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'post-1',
            status: 'SCHEDULED',
            telegramRemoteStatus: 'SCHEDULED',
            telegramIdLastCheckedAt: new Date('2026-09-15T10:00:30.000Z'),
          },
        ]),
      },
    };
    const service = new CrossPromotionPlanLifecycleService(
      prisma as never,
      { deletePublishedManagedPosts: jest.fn() } as never,
      { sendPublicationConfirmation: jest.fn() } as never,
    );

    await service.processDueActions(now);

    expect(prisma.crossPromotionPlan.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        id: 'plan-1',
        workspaceId: 'workspace-1',
        updatedAt: expect.any(Date),
      }),
      data: expect.objectContaining({
        status: 'SCHEDULED',
        nextDueAt: new Date('2026-09-15T10:01:15.000Z'),
        lastError: null,
      }),
    });
  });

  it('marks a plan active when a partner placement reaches its scheduled time', async () => {
    const plan = {
      ...duePlan,
      nextDueAt: new Date('2026-09-15T10:00:00.000Z'),
      publicationPost: {
        ...duePlan.publicationPost,
        partnerPlacements: [
          {
            telegramChannelId: 'partner-channel-1',
            scheduledAt: '2026-09-15T10:00:00.000Z',
          },
        ],
      },
    };
    const prisma = {
      crossPromotionLifecycleDeletion: { findMany: jest.fn().mockResolvedValue([]) },
      crossPromotionPlan: {
        findMany: jest.fn().mockResolvedValue([plan]),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      telegramManagedPost: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new CrossPromotionPlanLifecycleService(
      prisma as never,
      { deletePublishedManagedPosts: jest.fn() } as never,
      { sendPublicationConfirmation: jest.fn() } as never,
    );

    await service.processDueActions(new Date('2026-09-15T10:01:00.000Z'));

    expect(prisma.crossPromotionPlan.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        id: 'plan-1',
        workspaceId: 'workspace-1',
        updatedAt: expect.any(Date),
      }),
      data: expect.objectContaining({
        status: 'ACTIVE',
        nextDueAt: new Date('2026-09-16T10:00:00.000Z'),
        lastError: null,
      }),
    });
  });
});
