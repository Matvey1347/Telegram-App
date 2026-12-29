import { Logger } from '@nestjs/common';
import { CrossPromotionPlanReadService } from './cross-promotion-plan-read.service';

describe('CrossPromotionPlanReadService', () => {
  afterEach(() => jest.restoreAllMocks());

  it('does not turn a debt-only draft into a completed plan or its active plan into a draft', async () => {
    const target = {
      telegramChannelId: 'target',
      promoId: 'promo',
      inviteLinkId: 'link',
    };
    const debt = {
      id: 'debt',
      planId: 'plan',
      side: 'MINE',
      placements: [],
      targetChannelId: null,
      createdAt: new Date(),
    };
    const prisma = {
      crossPromotionPendingPlacement: {
        findMany: jest.fn().mockResolvedValue([debt]),
      },
      workspaceJob: { findMany: jest.fn().mockResolvedValue([]) },
      telegramChannel: { findMany: jest.fn().mockResolvedValue([]) },
      promo: { findMany: jest.fn().mockResolvedValue([]) },
      telegramInviteLink: { findMany: jest.fn().mockResolvedValue([]) },
      telegramInviteLinkSnapshot: {
        findMany: jest.fn().mockResolvedValue([]),
        groupBy: jest.fn().mockResolvedValue([]),
      },
      telegramChannelAudienceSnapshot: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      telegramManagedPost: { findMany: jest.fn().mockResolvedValue([]) },
      telegramPost: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new CrossPromotionPlanReadService(prisma as never);
    const row = {
      id: 'plan',
      workspaceId: 'workspace-1',
      kind: 'DIRECT_MUTUAL',
      title: 'VP',
      status: 'DRAFT',
      deferredOwnOnly: true,
      publisherChannelIds: ['own'],
      partnerChannelIds: [],
      targets: [target],
      scheduledAt: new Date('2020-01-01'),
      trackingEndsAt: new Date('2020-01-02'),
      baselineTargetCounters: [
        { inviteLinkId: 'link', joinedCount: 0, requestedCount: 0 },
      ],
      baselinePublisherSubscribers: [],
      placementPostIds: [],
      createdAt: new Date('2020-01-01'),
      updatedAt: new Date('2020-01-01'),
      publicationPost: {
        text: '',
        publisherPublications: [],
        publisherPlacements: [],
        partnerPostSource: 'PROMO',
        partnerPublications: [
          { id: 'partner', target, post: { text: 'Ready' }, placements: [] },
        ],
      },
    };
    expect((await service.shape('workspace-1', row as never)).status).toBe(
      'DRAFT',
    );
    expect(
      (
        await service.shape('workspace-1', {
          ...row,
          status: 'ACTIVE',
        } as never)
      ).status,
    ).toBe('ACTIVE');
    prisma.crossPromotionPendingPlacement.findMany.mockImplementation(
      ({ where }: { where: Record<string, unknown> }) =>
        Promise.resolve('resolvedAt' in where ? [] : [debt]),
    );
    expect((await service.shape('workspace-1', row as never)).status).toBe(
      'DRAFT',
    );
    expect(
      (
        await service.shape('workspace-1', {
          ...row,
          status: 'ACTIVE',
          trackingEndsAt: null,
        } as never)
      ).status,
    ).toBe('ACTIVE');
    const future = '2100-01-01T10:00:00Z';
    prisma.telegramManagedPost.findMany.mockResolvedValue([
      { id: 'post', telegramMessageIds: [], telegramRemoteStatus: 'NONE' },
    ] as never);
    expect(
      (
        await service.shape('workspace-1', {
          ...row,
          status: 'ACTIVE',
          trackingEndsAt: null,
          placementPostIds: [
            {
              managedPostId: 'post',
              telegramChannelId: 'own',
              publicationId: 'debt',
            },
          ],
          publicationPost: {
            ...row.publicationPost,
            text: 'Own',
            publisherPublications: [
              {
                id: 'debt',
                post: { text: 'Own' },
                placements: [{ telegramChannelId: 'own', scheduledAt: future }],
              },
            ],
          },
        } as never)
      ).status,
    ).toBe('ACTIVE');
    expect(
      (
        await service.shape('workspace-1', {
          ...row,
          status: 'ACTIVE',
          trackingEndsAt: null,
          deferredOwnOnly: false,
          placementPostIds: [
            {
              managedPostId: 'post',
              telegramChannelId: 'own',
              publicationId: 'debt',
            },
          ],
          publicationPost: {
            ...row.publicationPost,
            text: 'Own',
            publisherPublications: [
              {
                id: 'debt',
                post: { text: 'Own' },
                placements: [{ telegramChannelId: 'own', scheduledAt: future }],
              },
            ],
          },
        } as never)
      ).status,
    ).toBe('SCHEDULED');
    prisma.crossPromotionPendingPlacement.findMany.mockResolvedValue([]);
    expect(
      (
        await service.shape('workspace-1', {
          ...row,
          deferredOwnOnly: false,
        } as never)
      ).status,
    ).toBe('COMPLETED');
    expect(
      (
        await service.shape('workspace-1', {
          ...row,
          status: 'ACTIVE',
          trackingEndsAt: null,
          deferredOwnOnly: false,
        } as never)
      ).status,
    ).toBe('DRAFT');
  });

  it.each(['OWN_CHANNELS', 'DIRECT_MUTUAL'])(
    'keeps a %s placement scheduled until Telegram confirms a published message',
    async (kind) => {
      const managedPosts = [
        {
          id: 'post-1',
          telegramChannelId: 'channel-1',
          telegramMessageIds: [] as string[],
          telegramRemoteStatus: 'PUBLISHED',
          publishedAt: null as Date | null,
        },
      ];
      const service = new CrossPromotionPlanReadService({
        crossPromotionPendingPlacement: { findMany: jest.fn().mockResolvedValue([]) },
        workspaceJob: { findMany: jest.fn().mockResolvedValue([]) },
        telegramChannel: { findMany: jest.fn().mockResolvedValue([]) },
        promo: { findMany: jest.fn().mockResolvedValue([]) },
        telegramInviteLink: { findMany: jest.fn().mockResolvedValue([]) },
        telegramInviteLinkSnapshot: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        telegramChannelAudienceSnapshot: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        telegramManagedPost: {
          findMany: jest
            .fn()
            .mockImplementation(() => Promise.resolve(managedPosts)),
        },
        telegramPost: { findMany: jest.fn().mockResolvedValue([]) },
      } as never);
      const plan = {
        id: 'plan-1',
        workspaceId: 'workspace-1',
        createdByUserId: 'user-1',
        kind,
        title: 'Own channels',
        advertiserId: null,
        status: 'SCHEDULED',
        publisherChannelIds: ['channel-1'],
        partnerChannelIds: [],
        targets: [],
        publicationPost: { title: '', text: '', imageUrls: [], buttonRows: [] },
        scheduledAt: new Date('2020-01-01T08:10:00.000Z'),
        trackingEndsAt: null,
        nextDueAt: null,
        baselineTargetCounters: [],
        baselinePublisherSubscribers: [],
        placementPostIds: [
          { telegramChannelId: 'channel-1', managedPostId: 'post-1' },
        ],
        createdAt: new Date('2020-01-01T08:00:00.000Z'),
        updatedAt: new Date('2020-01-01T08:00:00.000Z'),
      } as Record<string, unknown>;

      expect((await service.shape('workspace-1', plan as never)).status).toBe(
        'SCHEDULED',
      );
      const staleAddition = await service.shape('workspace-1', {
        ...plan,
        status: 'RESCHEDULING',
        claimType: 'ADDITION',
        claimToken: 'pending:debt-a:00000000-0000-4000-8000-000000000001',
        lastError: null,
      } as never);
      expect(staleAddition).toMatchObject({
        additionInterrupted: true,
        recoveryPendingId: 'debt-a',
        status: 'DRAFT',
      });
      expect((await service.shape('workspace-1', {
        ...plan, status: 'RESCHEDULING', claimType: 'ADDITION', claimToken: 'ordinary-token',
      } as never)).recoveryPendingId).toBeNull();
      const activeAddition = await service.shape('workspace-1', {
        ...plan,
        status: 'RESCHEDULING',
        claimType: 'ADDITION',
        lastError: null,
        updatedAt: new Date(),
      } as never);
      expect(activeAddition.additionInterrupted).toBe(false);
      expect(
        (
          await service.shape('workspace-1', {
            ...plan,
            status: 'RESCHEDULING',
            claimType: 'RESCHEDULING',
            lastError: null,
          } as never)
        ).additionInterrupted,
      ).toBe(false);
      const interrupted = await service.shape('workspace-1', {
        ...plan, status: 'RESCHEDULING', title: 'Edited promotion', lastError: null,
      } as never);
      expect(interrupted).toMatchObject({
        status: 'DRAFT', title: 'Edited promotion',
        lastError: expect.stringContaining('Scheduling was interrupted'),
      });
      expect(
        (
          await service.shape('workspace-1', {
            ...plan,
            status: 'ACTIVE',
          } as never)
        ).status,
      ).toBe('SCHEDULED');
      managedPosts[0].telegramMessageIds.push('42');
      const expectedStatus = kind === 'OWN_CHANNELS' ? 'COMPLETED' : 'ACTIVE';
      expect((await service.shape('workspace-1', plan as never)).status).toBe(
        expectedStatus,
      );
      if (kind === 'OWN_CHANNELS') {
        managedPosts[0].publishedAt = new Date(Date.now() - 23 * 60 * 60 * 1000);
        expect((await service.shape('workspace-1', plan as never)).status).toBe(
          'ACTIVE',
        );
        managedPosts[0].publishedAt = new Date(Date.now() - 24 * 60 * 60 * 1000);
        expect((await service.shape('workspace-1', plan as never)).status).toBe(
          'COMPLETED',
        );
        managedPosts[0].publishedAt = null;
      }
      // A Telegram copy can remain visible after campaign tracking ends.
      for (const status of ['ACTIVE', 'COMPLETED']) {
        const result = await service.shape('workspace-1', {
          ...plan,
          status,
          trackingEndsAt: new Date('2020-01-03T08:10:00.000Z'),
        } as never);
        expect(result.status).toBe('COMPLETED');
        expect(result.placementPostIds[0].isPublishedInTelegram).toBe(true);
      }
      const legacyEndedPlacement = await service.shape('workspace-1', {
        ...plan,
        status: 'ACTIVE',
        publicationPost: {
          ...(plan.publicationPost as object),
          publisherPublications: [{
            id: 'promotion-1',
            placements: [{
              telegramChannelId: 'channel-1',
              scheduledAt: '2020-01-01T08:10:00.000Z',
              deleteAt: '2020-01-03T08:10:00.000Z',
            }],
          }],
        },
      } as never);
      expect(legacyEndedPlacement.status).toBe('COMPLETED');
      expect((await service.shape('workspace-1', {
        ...plan,
        status: 'COMPLETED',
      } as never)).status).toBe('COMPLETED');
      managedPosts[0].telegramRemoteStatus = 'AUTO_DELETED';
      expect((await service.shape('workspace-1', plan as never)).status).toBe(
        'SCHEDULED',
      );
    },
  );

  it.each([
    ['2099-01-01T10:00:00.000Z', null],
    ['2026-09-28T10:00:00.000Z', 7_843],
  ])('counts each published placement once, including albums (%s)', async (scheduledAt, expectedViews) => {
    const service = new CrossPromotionPlanReadService({
      crossPromotionPendingPlacement: { findMany: jest.fn().mockResolvedValue([]) },
      workspaceJob: { findMany: jest.fn().mockResolvedValue([]) },
      telegramChannel: { findMany: jest.fn().mockResolvedValue([]) },
      promo: { findMany: jest.fn().mockResolvedValue([]) },
      telegramInviteLink: { findMany: jest.fn().mockResolvedValue([]) },
      telegramInviteLinkSnapshot: { findMany: jest.fn().mockResolvedValue([]), groupBy: jest.fn().mockResolvedValue([]) },
      telegramChannelAudienceSnapshot: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      telegramManagedPost: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'post-1',
            telegramChannelId: 'channel-1',
            telegramMessageIds: ['42', '43'],
            telegramRemoteStatus: 'PUBLISHED',
          },
          {
            id: 'post-2',
            telegramChannelId: 'channel-1',
            telegramMessageIds: ['44'],
            telegramRemoteStatus: 'PUBLISHED',
          },
        ]),
      },
      telegramPost: {
        findMany: jest.fn().mockResolvedValue([
          {
            telegramChannelId: 'channel-1',
            telegramMessageId: '42',
            viewsCount: 3943,
            reactionsCount: 0,
          },
          { telegramChannelId: 'channel-1', telegramMessageId: '43', viewsCount: 3943, reactionsCount: 0 },
          { telegramChannelId: 'channel-1', telegramMessageId: '44', viewsCount: 3900, reactionsCount: 0 },
        ]),
      },
    } as never);

    const result = await service.shape('workspace-1', {
      id: 'plan-1',
      workspaceId: 'workspace-1',
      createdByUserId: 'user-1',
      kind: 'DIRECT_MUTUAL',
      title: 'Future placement',
      advertiserId: null,
      status: 'SCHEDULED',
      publisherChannelIds: ['channel-1'],
      partnerChannelIds: [],
      targets: [],
      publicationPost: {
        title: '',
        text: '',
        imageUrls: [],
        buttonRows: [],
        publisherPlacements: [
          {
            telegramChannelId: 'channel-1',
            scheduledAt,
          },
        ],
      },
      scheduledAt: new Date(scheduledAt),
      trackingEndsAt: null,
      nextDueAt: null,
      baselineTargetCounters: [],
      baselinePublisherSubscribers: [],
      placementPostIds: [
        { telegramChannelId: 'channel-1', managedPostId: 'post-1' },
        { telegramChannelId: 'channel-1', managedPostId: 'post-2' },
      ],
      createdAt: new Date('2026-09-28T10:00:00.000Z'),
      updatedAt: new Date('2026-09-28T10:00:00.000Z'),
    } as never);

    expect(result.publisherResults[0].postViews).toBe(expectedViews);
  });

  it('sums the 72-hour views of every placement, recovering one that has no message id yet', async () => {
    const service = new CrossPromotionPlanReadService({
      crossPromotionPendingPlacement: { findMany: jest.fn().mockResolvedValue([]) },
      workspaceJob: { findMany: jest.fn().mockResolvedValue([]) },
      telegramChannel: { findMany: jest.fn().mockResolvedValue([]) },
      promo: { findMany: jest.fn().mockResolvedValue([]) },
      telegramInviteLink: { findMany: jest.fn().mockResolvedValue([]) },
      telegramInviteLinkSnapshot: { findMany: jest.fn().mockResolvedValue([]), groupBy: jest.fn().mockResolvedValue([]) },
      telegramChannelAudienceSnapshot: { findMany: jest.fn().mockResolvedValue([]) },
      telegramManagedPost: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'post-1', telegramChannelId: 'channel-1', telegramMessageIds: ['42'], telegramRemoteStatus: 'PUBLISHED', scheduledAt: new Date('2026-09-28T10:00:00.000Z') },
          { id: 'post-2', telegramChannelId: 'channel-1', telegramMessageIds: [], telegramRemoteStatus: 'PUBLISHED', scheduledAt: null },
        ]),
      },
      telegramPost: {
        findMany: jest.fn().mockImplementation(({ where }: { where: { OR: Array<{ text?: string }> } }) =>
          Promise.resolve(where.OR[0]?.text
            ? [{ telegramChannelId: 'channel-1', telegramMessageId: '50', text: 'Ad', postDate: new Date('2026-09-29T10:00:00.000Z'),
                viewsCount: 800, performance: null, reactionsCount: 1 },
              // An unrelated post with the same text near the delivered first slot.
              { telegramChannelId: 'channel-1', telegramMessageId: '51', text: 'Ad', postDate: new Date('2026-09-28T10:30:00.000Z'),
                viewsCount: 5000, performance: null, reactionsCount: 1 }]
            : [{ telegramChannelId: 'channel-1', telegramMessageId: '42', viewsCount: 1500,
                performance: { views72h: 1000 }, reactionsCount: 2 }])),
      },
    } as never);

    const result = await service.shape('workspace-1', {
      id: 'plan-2', workspaceId: 'workspace-1', createdByUserId: 'user-1', kind: 'DIRECT_MUTUAL',
      title: 'Two days', advertiserId: null, status: 'SCHEDULED',
      publisherChannelIds: ['channel-1'], partnerChannelIds: [], targets: [],
      publicationPost: {
        title: '', text: 'Ad', imageUrls: [], buttonRows: [],
        publisherPlacements: [
          { telegramChannelId: 'channel-1', scheduledAt: '2026-09-28T10:00:00.000Z' },
          { telegramChannelId: 'channel-1', scheduledAt: '2026-09-29T10:00:00.000Z' },
        ],
      },
      scheduledAt: new Date('2026-09-28T10:00:00.000Z'), trackingEndsAt: null, nextDueAt: null,
      baselineTargetCounters: [], baselinePublisherSubscribers: [],
      placementPostIds: [
        { telegramChannelId: 'channel-1', managedPostId: 'post-1' },
        { telegramChannelId: 'channel-1', managedPostId: 'post-2' },
      ],
      createdAt: new Date('2026-09-28T09:00:00.000Z'), updatedAt: new Date('2026-09-29T11:00:00.000Z'),
    } as never);

    // 1000 (72h of the first placement) + 800 (latest known of the second); the stranger's 5000 is ignored.
    expect(result.publisherResults[0].postViews).toBe(1800);
  });

  it('uses workspace-scoped tracking-end counters for totals and placement deltas', async () => {
    const trackingEndsAt = new Date('2026-09-17T12:00:00.000Z');
    const telegramInviteLinkSnapshot = {
      groupBy: jest.fn().mockResolvedValue([{ inviteLinkId: 'link-1', _max: { requestedCount: 72 } }]),
      findMany: jest.fn().mockResolvedValue([
        {
          inviteLinkId: 'link-1',
          syncedAt: new Date('2026-09-17T11:59:00.000Z'),
          joinedCount: 12,
          requestedCount: 4,
        },
        {
          inviteLinkId: 'link-1',
          syncedAt: new Date('2026-09-17T12:30:00.000Z'),
          joinedCount: 15,
          requestedCount: 6,
        },
        {
          inviteLinkId: 'link-2',
          syncedAt: new Date('2026-09-17T11:59:00.000Z'),
          joinedCount: 9,
          requestedCount: 3,
        },
      ]),
    };
    const service = new CrossPromotionPlanReadService({
      crossPromotionPendingPlacement: { findMany: jest.fn().mockResolvedValue([]) },
      workspaceJob: { findMany: jest.fn().mockResolvedValue([]) },
      telegramChannel: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'channel-1',
            title: 'Target',
            photoUrl: null,
            currentSubscribersCount: 100,
          },
        ]),
      },
      promo: { findMany: jest.fn().mockResolvedValue([]) },
      telegramInviteLink: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'link-1',
            url: 'https://t.me/+target',
            joinedCount: 99,
            requestedCount: 50,
            joinedObserved: true, requestedObserved: true,
            joinedObservedAt: new Date(), requestedObservedAt: new Date(),
          },
          {
            id: 'link-2',
            url: 'https://t.me/+other',
            joinedCount: 9,
            requestedCount: 3,
            joinedObserved: true,
            requestedObserved: true,
            joinedObservedAt: new Date(),
            requestedObservedAt: new Date(),
          },
        ]),
      },
      telegramInviteLinkSnapshot,
      telegramChannelAudienceSnapshot: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      telegramManagedPost: { findMany: jest.fn().mockResolvedValue([]) },
    } as never);

    const result = await service.shape('workspace-1', {
      id: 'plan-1',
      workspaceId: 'workspace-1',
      createdByUserId: 'user-1',
      kind: 'DIRECT_MUTUAL',
      title: 'Plan',
      advertiserId: null,
      status: 'COMPLETED',
      publisherChannelIds: [],
      partnerChannelIds: [],
      targets: [
        {
          telegramChannelId: 'channel-1',
          promoId: null,
          inviteLinkId: 'link-1',
        },
        {
          telegramChannelId: 'channel-1',
          promoId: null,
          inviteLinkId: 'link-2',
          clientId: 'second',
        },
      ],
      publicationPost: {
        title: '',
        text: '',
        imageUrls: [],
        buttonRows: [],
        partnerPlacements: [
          {
            telegramChannelId: 'partner-1',
            scheduledAt: '2026-09-16T10:00:00.000Z',
            deleteAt: '2026-09-17T12:00:00.000Z',
          },
        ],
      },
      scheduledAt: new Date('2026-09-16T12:00:00.000Z'),
      trackingEndsAt,
      nextDueAt: null,
      baselineTargetCounters: [
        { inviteLinkId: 'link-1', joinedCount: 10, requestedCount: 2 },
        { inviteLinkId: 'link-2', joinedCount: 2, requestedCount: 1 },
      ],
      baselinePublisherSubscribers: [],
      placementPostIds: [],
      createdAt: new Date('2026-09-16T10:00:00.000Z'),
      updatedAt: new Date('2026-09-17T12:00:00.000Z'),
    } as never);

    expect(result.targetResults[0]).toEqual(
      expect.objectContaining({
        inviteLinkId: 'link-1',
        inviteLinkTotalJoinedCount: 15,
        inviteLinkTotalRequestedCount: 6,
        joinedCount: 5,
        requestedCount: 4,
        currentJoinedCount: 99,
        currentRequestedCount: 50,
        peakRequestedCount: 72,
      }),
    );
    expect(result.targetResults[1]).toEqual(
      expect.objectContaining({
        inviteLinkId: 'link-2',
        joinedCount: 7,
        requestedCount: 2,
      }),
    );
    expect(telegramInviteLinkSnapshot.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        // Jest asymmetric matchers are intentionally dynamic at this assertion boundary.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        where: expect.objectContaining({
          workspaceId: 'workspace-1',
          inviteLinkId: { in: ['link-1', 'link-2'] },
          syncedAt: {
            lte: new Date(trackingEndsAt.getTime() + 30 * 3_600_000),
          },
        }),
      }),
    );
  });

  it('presents a past draft with captured attribution baselines as completed', async () => {
    const service = new CrossPromotionPlanReadService({
      crossPromotionPendingPlacement: { findMany: jest.fn().mockResolvedValue([]) },
      workspaceJob: { findMany: jest.fn().mockResolvedValue([]) },
      telegramChannel: { findMany: jest.fn().mockResolvedValue([]) },
      promo: { findMany: jest.fn().mockResolvedValue([]) },
      telegramInviteLink: { findMany: jest.fn().mockResolvedValue([]) },
      telegramInviteLinkSnapshot: { findMany: jest.fn().mockResolvedValue([]), groupBy: jest.fn().mockResolvedValue([]) },
      telegramChannelAudienceSnapshot: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      telegramManagedPost: { findMany: jest.fn().mockResolvedValue([]) },
    } as never);

    const result = await service.shape('workspace-1', {
      id: 'failed-history-plan',
      workspaceId: 'workspace-1',
      createdByUserId: 'user-1',
      kind: 'DIRECT_MUTUAL',
      title: 'Historical plan',
      advertiserId: null,
      status: 'DRAFT',
      lastError: 'Schedule date must be in the future',
      publisherChannelIds: [],
      partnerChannelIds: [],
      targets: [],
      publicationPost: { title: '', text: '', imageUrls: [], buttonRows: [] },
      scheduledAt: new Date('2026-09-14T10:00:00.000Z'),
      trackingEndsAt: null,
      nextDueAt: null,
      baselineTargetCounters: [
        { inviteLinkId: 'link-1', joinedCount: 3, requestedCount: 1 },
      ],
      baselinePublisherSubscribers: [],
      placementPostIds: [],
      createdAt: new Date('2026-09-14T09:00:00.000Z'),
      updatedAt: new Date('2026-09-14T10:00:00.000Z'),
    } as never);

    expect(result.status).toBe('COMPLETED');
    expect(result.lastError).toBeNull();
  });

  it('recovers views for a historical placement whose old failed reschedule lost post ids', async () => {
    const telegramPost = {
      findMany: jest.fn().mockResolvedValue([
        {
          telegramChannelId: 'publisher-1',
          telegramMessageId: '77',
          text: 'Original placement text',
          postDate: new Date('2026-09-14T09:00:00.000Z'),
          viewsCount: 321,
          reactionsCount: 9,
        },
        {
          telegramChannelId: 'publisher-1',
          telegramMessageId: '78',
          text: 'Original placement text',
          postDate: new Date('2026-09-15T09:00:00.000Z'),
          viewsCount: 400,
          reactionsCount: 5,
        },
        {
          telegramChannelId: 'publisher-1',
          telegramMessageId: '79',
          text: 'Different campaign on the same channel',
          postDate: new Date('2026-09-14T09:00:00.000Z'),
          viewsCount: 900,
          reactionsCount: 4,
        },
      ]),
    };
    const service = new CrossPromotionPlanReadService({
      crossPromotionPendingPlacement: { findMany: jest.fn().mockResolvedValue([]) },
      workspaceJob: { findMany: jest.fn().mockResolvedValue([]) },
      telegramChannel: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'publisher-1',
            title: 'Publisher',
            photoUrl: null,
            currentSubscribersCount: 100,
          },
        ]),
      },
      promo: { findMany: jest.fn().mockResolvedValue([]) },
      telegramInviteLink: { findMany: jest.fn().mockResolvedValue([]) },
      telegramInviteLinkSnapshot: { findMany: jest.fn().mockResolvedValue([]), groupBy: jest.fn().mockResolvedValue([]) },
      telegramChannelAudienceSnapshot: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      telegramManagedPost: { findMany: jest.fn().mockResolvedValue([]) },
      telegramPost,
    } as never);

    const result = await service.shape('workspace-1', {
      id: 'recovered-plan',
      workspaceId: 'workspace-1',
      createdByUserId: 'user-1',
      kind: 'DIRECT_MUTUAL',
      title: 'Recovered plan',
      advertiserId: null,
      status: 'COMPLETED',
      publisherChannelIds: ['publisher-1'],
      partnerChannelIds: [],
      targets: [],
      publicationPost: {
        title: 'Partner post',
        text: 'Original placement text',
        imageUrls: [],
        buttonRows: [],
        publisherPlacements: [
          {
            telegramChannelId: 'publisher-1',
            scheduledAt: '2026-09-14T09:00:00.000Z',
          },
          {
            telegramChannelId: 'publisher-1',
            scheduledAt: '2026-09-15T09:00:00.000Z',
          },
        ],
      },
      scheduledAt: new Date('2026-09-14T09:00:00.000Z'),
      trackingEndsAt: null,
      nextDueAt: null,
      baselineTargetCounters: [],
      baselinePublisherSubscribers: [],
      placementPostIds: [],
      createdAt: new Date('2026-09-13T10:00:00.000Z'),
      updatedAt: new Date('2026-09-18T10:00:00.000Z'),
    } as never);

    expect(result.publisherResults[0]).toEqual(
      expect.objectContaining({ postViews: 721, postReactions: 14 }),
    );
    expect(telegramPost.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        // Jest's asymmetric matchers are intentionally untyped at this assertion boundary.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        where: expect.objectContaining({
          workspaceId: 'workspace-1',
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          OR: expect.arrayContaining([
            expect.objectContaining({
              telegramChannelId: 'publisher-1',
              text: 'Original placement text',
            }),
          ]),
        }),
      }),
    );
  });

  it('shows the job working on a plan to whoever reads the page, in one query for all cards', async () => {
    const jobs = [
      {
        id: 'job-1',
        workspaceId: 'workspace-1',
        kind: 'cross_promotion.schedule',
        status: 'RUNNING',
        phase: 'EXECUTING',
        progressCompleted: 2,
        progressTotal: 5,
        failedCount: 0,
        subjectType: 'CROSS_PROMOTION_PLAN',
        subjectId: 'plan-busy',
      },
      {
        id: 'job-foreign',
        workspaceId: 'workspace-2',
        kind: 'cross_promotion.schedule',
        status: 'RUNNING',
        phase: 'EXECUTING',
        progressCompleted: 1,
        progressTotal: 9,
        failedCount: 0,
        subjectType: 'CROSS_PROMOTION_PLAN',
        subjectId: 'plan-idle',
      },
    ];
    const findJobs = jest.fn(
      ({
        where,
      }: {
        where: { workspaceId: string; subjectId: { in: string[] } };
      }) =>
        Promise.resolve(
          jobs.filter(
            (job) =>
              job.workspaceId === where.workspaceId &&
              where.subjectId.in.includes(job.subjectId),
          ),
        ),
    );
    const service = new CrossPromotionPlanReadService({
      crossPromotionPendingPlacement: { findMany: jest.fn().mockResolvedValue([]) },
      workspaceJob: { findMany: findJobs },
      telegramChannel: { findMany: jest.fn().mockResolvedValue([]) },
      promo: { findMany: jest.fn().mockResolvedValue([]) },
      telegramInviteLink: { findMany: jest.fn().mockResolvedValue([]) },
      telegramInviteLinkSnapshot: {
        findMany: jest.fn().mockResolvedValue([]),
        groupBy: jest.fn().mockResolvedValue([]),
      },
      telegramChannelAudienceSnapshot: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      telegramManagedPost: { findMany: jest.fn().mockResolvedValue([]) },
    } as never);
    const plan = (id: string) => ({
      id,
      workspaceId: 'workspace-1',
      createdByUserId: 'user-1',
      kind: 'OWN_CHANNELS',
      title: id,
      advertiserId: null,
      status: 'DRAFT',
      publisherChannelIds: [],
      partnerChannelIds: [],
      targets: [],
      publicationPost: { title: '', text: '', imageUrls: [], buttonRows: [] },
      scheduledAt: new Date(Date.now() + 3_600_000),
      trackingEndsAt: null,
      nextDueAt: null,
      baselineTargetCounters: [],
      baselinePublisherSubscribers: [],
      placementPostIds: [],
      createdAt: new Date('2026-09-14T09:00:00.000Z'),
      updatedAt: new Date('2026-09-14T10:00:00.000Z'),
    });

    const page = await service.shapeMany('workspace-1', [
      plan('plan-idle'),
      plan('plan-busy'),
    ] as never);

    expect(page.map((item) => [item.id, item.activeJob])).toEqual([
      ['plan-idle', null],
      [
        'plan-busy',
        {
          id: 'job-1',
          kind: 'cross_promotion.schedule',
          status: 'RUNNING',
          progress: { phase: 'EXECUTING', completed: 2, total: 5, failed: 0 },
        },
      ],
    ]);
    expect(findJobs).toHaveBeenCalledTimes(1);
  });

  it('still answers with the plan when the job table cannot be read', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const service = new CrossPromotionPlanReadService({
      crossPromotionPendingPlacement: { findMany: jest.fn().mockResolvedValue([]) },
      workspaceJob: {
        findMany: jest.fn().mockRejectedValue(new Error('job table is gone')),
      },
      telegramChannel: { findMany: jest.fn().mockResolvedValue([]) },
      promo: { findMany: jest.fn().mockResolvedValue([]) },
      telegramInviteLink: { findMany: jest.fn().mockResolvedValue([]) },
      telegramInviteLinkSnapshot: {
        findMany: jest.fn().mockResolvedValue([]),
        groupBy: jest.fn().mockResolvedValue([]),
      },
      telegramChannelAudienceSnapshot: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      telegramManagedPost: { findMany: jest.fn().mockResolvedValue([]) },
    } as never);

    const result = await service.shape('workspace-1', {
      id: 'plan-saved',
      workspaceId: 'workspace-1',
      createdByUserId: 'user-1',
      kind: 'OWN_CHANNELS',
      title: 'Saved plan',
      advertiserId: null,
      status: 'DRAFT',
      publisherChannelIds: [],
      partnerChannelIds: [],
      targets: [],
      publicationPost: { title: '', text: '', imageUrls: [], buttonRows: [] },
      scheduledAt: new Date(Date.now() + 3_600_000),
      trackingEndsAt: null,
      nextDueAt: null,
      baselineTargetCounters: [],
      baselinePublisherSubscribers: [],
      placementPostIds: [],
      createdAt: new Date('2026-09-14T09:00:00.000Z'),
      updatedAt: new Date('2026-09-14T10:00:00.000Z'),
    } as never);

    expect(result).toEqual(
      expect.objectContaining({ id: 'plan-saved', activeJob: null }),
    );
  });
});
