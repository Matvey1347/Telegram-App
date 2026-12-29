import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CrossPromotionPlansService } from './cross-promotion-plans.service';
import { CrossPromotionPlanReadService } from './cross-promotion-plan-read.service';
import * as scheduledTaskWakeNotifier from '../../../common/scheduled-task-wake-notifier';

const payload = {
  kind: 'DIRECT_MUTUAL' as const,
  title: 'Mentor ↔ Partner',
  publisherChannelIds: ['publisher-1'],
  targets: [
    {
      telegramChannelId: 'target-1',
      promoId: 'promo-1',
      inviteLinkId: 'link-1',
    },
  ],
  publicationPost: {
    iconId: 'icon-1',
    title: 'Partner post',
    text: 'Partner content',
    imageUrls: [],
    buttonRows: [],
  },
  scheduledAt: '2026-09-15T08:00:00.000Z',
};

function setup() {
  const row = {
    id: 'plan-1',
    workspaceId: 'workspace-1',
    createdByUserId: 'user-1',
    status: 'DRAFT',
    trackingEndsAt: null,
    placementPostIds: [],
    baselineTargetCounters: [
      { inviteLinkId: 'link-1', joinedCount: 10, requestedCount: 2 },
    ],
    baselinePublisherSubscribers: [
      { telegramChannelId: 'publisher-1', subscribersCount: 1000 },
    ],
    createdAt: new Date(),
    updatedAt: new Date(),
    ...payload,
    partnerChannelIds: ['partner-1'],
    scheduledAt: new Date(payload.scheduledAt),
  };
  const prisma = {
    telegramChannel: {
      findMany: jest
        .fn()
        .mockImplementation(
          ({
            select,
            where,
          }: {
            select?: Record<string, unknown>;
            where?: { id?: { in?: string[] } };
          }) => {
            if (select?.adminLinks) {
              return [
                { id: 'publisher-1', adminLinks: [{ id: 'admin-1' }] },
                { id: 'partner-1', adminLinks: [] },
                { id: 'target-1', adminLinks: [{ id: 'admin-2' }] },
              ].filter((channel) => where?.id?.in?.includes(channel.id));
            }
            if (select?.title) {
              return [
                {
                  id: 'publisher-1',
                  title: 'Publisher',
                  photoUrl: null,
                  currentSubscribersCount: 995,
                },
                {
                  id: 'partner-1',
                  title: 'Partner',
                  photoUrl: null,
                  currentSubscribersCount: 2000,
                },
                {
                  id: 'target-1',
                  title: 'Target',
                  photoUrl: null,
                  currentSubscribersCount: 500,
                },
              ];
            }
            return [{ id: 'publisher-1', currentSubscribersCount: 1000 }];
          },
        ),
    },
    promo: {
      findMany: jest
        .fn()
        .mockImplementation(
          ({ select }: { select?: Record<string, unknown> }) =>
            select?.telegramChannelId
              ? [{ id: 'promo-1', telegramChannelId: 'target-1' }]
              : [{ id: 'promo-1', title: 'Target promo' }],
        ),
    },
    telegramInviteLink: {
      findMany: jest
        .fn()
        .mockImplementation(
          ({ select }: { select?: Record<string, unknown> }) =>
            select?.telegramChannelId
              ? [
                  {
                    id: 'link-1',
                    telegramChannelId: 'target-1',
                    joinedCount: 10,
                    requestedCount: 2,
                    createdAt: new Date('2026-09-01T08:00:00.000Z'),
                  },
                ]
              : [
                  {
                    id: 'link-1',
                    url: 'https://t.me/+track',
                    joinedCount: 14,
                    requestedCount: 3,
                  },
                ],
        ),
    },
    telegramInviteLinkSnapshot: {
      findMany: jest.fn().mockResolvedValue([]),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    telegramChannelAudienceSnapshot: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    telegramManagedPost: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    telegramPost: { findMany: jest.fn().mockResolvedValue([]) },
    telegramAdvertiser: {
      findFirst: jest.fn().mockResolvedValue({ id: 'advertiser-1' }),
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'advertiser-1',
          displayName: 'Partner client',
          telegramUsername: '@partner',
          crmPeers: [
            { photoUrl: null },
            { photoUrl: 'https://cdn.example/client.jpg' },
          ],
        },
      ]),
    },
    icon: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'icon-1',
          type: 'emoji',
          name: 'Handshake',
          emoji: '🤝',
          imageUrl: null,
        },
      ]),
    },
    $executeRaw: jest.fn().mockResolvedValue(1),
    crossPromotionPendingPlacement: { findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn() },
    workspaceJob: { findMany: jest.fn().mockResolvedValue([]) },
    crossPromotionPlan: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest
        .fn()
        .mockResolvedValue({
          id: 'plan-1',
          placementPostIds: [],
        })
        .mockImplementation((query) =>
          Promise.resolve(
            query.select?.status && !query.where.id
              ? null
              : { id: 'plan-1', placementPostIds: [] },
          ),
        ),
      create: jest
        .fn()
        .mockImplementation(
          ({ data }: { data: { advertiserId?: string | null } }) =>
            Promise.resolve({
              ...row,
              advertiserId: data.advertiserId ?? null,
            }),
        ),
      update: jest
        .fn()
        .mockImplementation(({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({ ...row, status: 'COMPLETED', ...data }),
        ),
      updateMany: jest.fn(),
      updateManyAndReturn: jest.fn(),
      delete: jest.fn().mockResolvedValue({ id: 'plan-1' }),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const workspace = {
    resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
  };
  Object.assign(prisma, {
    $executeRaw: jest.fn().mockResolvedValue(0),
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'plan-1' }]),
    $transaction: jest.fn((callback: (tx: typeof prisma) => unknown) =>
      callback(prisma),
    ),
  });
  return {
    service: new CrossPromotionPlansService(
      prisma as never,
      workspace as never,
      new CrossPromotionPlanReadService(prisma as never),
      { register: jest.fn() } as never,
      { resolve: jest.fn() } as never,
    ),
    prisma,
    row,
  };
}

describe('CrossPromotionPlansService', () => {
  afterEach(() => jest.restoreAllMocks());

  it('preserves the newer edited draft when the first reschedule fails after a takeover', async () => {
    const { service, prisma, row } = setup();
    const previousLink = {
      managedPostId: 'old-post',
      telegramChannelId: 'publisher-1',
    };
    const plan = {
      ...row,
      status: 'SCHEDULED',
      lastError: null as string | null,
      revision: 0,
      updatedAt: new Date('2026-09-10T08:00:00.000Z'),
      placementPostIds: [previousLink],
    };
    const now = jest
      .spyOn(Date, 'now')
      .mockReturnValue(plan.updatedAt.getTime());
    prisma.crossPromotionPlan.updateManyAndReturn.mockImplementation(
      ({ where, data }) => {
        if (where.workspaceId !== plan.workspaceId || where.id !== plan.id)
          return [];
        const [eligibleStatuses, interrupted] = where.OR;
        const eligible =
          eligibleStatuses.status.in.includes(plan.status) ||
          (interrupted?.status === plan.status &&
            (plan.lastError !== interrupted.OR[0].lastError.not ||
              plan.updatedAt < interrupted.OR[1].updatedAt.lt));
        if (!eligible) return [];
        Object.assign(plan, data, {
          revision: plan.revision + 1,
          updatedAt: new Date(Date.now()),
        });
        return [{ revision: plan.revision }];
      },
    );
    prisma.crossPromotionPlan.updateMany.mockImplementation(
      ({ where, data }) => {
        if (
          where.workspaceId !== plan.workspaceId ||
          where.id !== plan.id ||
          where.status !== plan.status ||
          (where.revision !== undefined && where.revision !== plan.revision)
        )
          return { count: 0 };
        Object.assign(plan, data, { revision: plan.revision + 1 });
        return { count: 1 };
      },
    );
    const first = await service.claimRescheduling('user-1', plan.id, payload);
    await expect(service.claimRescheduling('user-1', plan.id)).rejects.toThrow(
      'being changed right now',
    );
    now.mockReturnValue(Date.now() + 5 * 60_000 + 1);
    const edited = {
      ...payload,
      title: 'Edited title',
      publicationPost: { ...payload.publicationPost, text: 'Edited content' },
      scheduledAt: '2026-09-16T08:00:00.000Z',
    };
    const second = await service.claimRescheduling('user-1', plan.id, edited);

    expect(plan).toMatchObject({
      status: 'RESCHEDULING',
      revision: second,
      title: edited.title,
      publicationPost: edited.publicationPost,
      scheduledAt: new Date(edited.scheduledAt),
      placementPostIds: [previousLink],
    });
    await expect(
      service.markRescheduling('user-1', plan.id, 'Late failure', {
        revision: first,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await service.markRescheduling('user-1', plan.id, 'Deletion uncertain', {
      revision: second,
      cleanupPending: true,
    });
    expect(plan).toMatchObject({
      status: 'RESCHEDULING',
      publicationPost: edited.publicationPost,
      lastError: 'Deletion uncertain',
      placementPostIds: [previousLink],
    });
    prisma.crossPromotionPlan.findFirst.mockResolvedValueOnce(plan as never);
    await expect(
      service.placementsForReschedule('user-1', plan.id),
    ).rejects.toThrow('This promotion is being changed right now');
    await expect(service.claimRescheduling('user-1', plan.id)).rejects.toThrow(
      'being changed right now',
    );
    await expect(
      service.claimRescheduling('user-1', plan.id, edited),
    ).resolves.toBeGreaterThan(second);
  });

  it('rejects a repeat placement before creating another plan', async () => {
    const { service, prisma } = setup();
    prisma.crossPromotionPlan.findFirst.mockResolvedValueOnce({
      status: 'DRAFT',
    } as never);

    await expect(service.create('user-1', payload)).rejects.toThrow(
      'Continue scheduling from its draft',
    );
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
    expect(prisma.crossPromotionPlan.create).not.toHaveBeenCalled();
    expect(prisma.crossPromotionPlan.updateMany).not.toHaveBeenCalled();
  });

  it('updates partner details without changing scheduled publications', async () => {
    const { service, prisma } = setup();

    await service.updateDetails('user-1', 'plan-1', {
      title: 'Mentor ↔ @marina_ads1',
      partnerTelegramUsername: '@marina_ads1',
    });

    expect(prisma.crossPromotionPlan.update).toHaveBeenCalledWith({
      where: { id: 'plan-1', workspaceId: 'workspace-1' },
      data: {
        title: 'Mentor ↔ @marina_ads1',
        advertiserId: null,
        partnerTelegramUsername: '@marina_ads1',
      },
    });
  });

  it('saves tracking selections using the pre-placement observation without rewriting scheduled posts', async () => {
    const { service, prisma, row } = setup();
    prisma.crossPromotionPlan.findFirst.mockResolvedValueOnce({
      ...row,
      status: 'SCHEDULED',
      targets: [],
      baselineTargetCounters: [],
    });
    prisma.telegramInviteLinkSnapshot.findMany.mockResolvedValueOnce([
      { inviteLinkId: 'link-1', joinedCount: 5, requestedCount: 1 },
    ]);
    await service.updateDetails('user-1', row.id, {
      title: row.title,
      targets: payload.targets,
    });
    const [update] = prisma.crossPromotionPlan.update.mock.calls[0];
    expect(update.data).toMatchObject({
      targets: payload.targets,
      baselineTargetCounters: [
        { inviteLinkId: 'link-1', joinedCount: 5, requestedCount: 1 },
      ],
    });
    expect(update.data).not.toHaveProperty('publicationPost');
    expect(update.data).not.toHaveProperty('placementPostIds');
  });

  it('keeps individual promo choices when changing a legacy shared post', async () => {
    const { service, prisma, row } = setup();
    const publicationPost = {
      ...payload.publicationPost,
      partnerPostSource: 'CUSTOM' as const,
    };
    prisma.crossPromotionPlan.findFirst.mockResolvedValueOnce({
      ...row,
      revision: 7,
      status: 'SCHEDULED',
      publicationPost,
    });
    await service.updateDetails('user-1', row.id, {
      title: row.title,
      targets: payload.targets,
      partnerPostSource: 'PROMO',
    });
    const [update] = prisma.crossPromotionPlan.update.mock.calls[0];
    expect(update.data).toMatchObject({
      publicationPost: { ...publicationPost, partnerPostSource: 'PROMO' },
    });
    expect(update.where).toMatchObject({ revision: 7 });
    expect(update.data).not.toHaveProperty('placementPostIds');
  });

  it('refuses a stale mode update instead of overwriting newer publication data', async () => {
    const { service, prisma, row } = setup();
    prisma.crossPromotionPlan.findFirst.mockResolvedValueOnce({
      ...row,
      revision: 7,
      status: 'SCHEDULED',
    });
    prisma.crossPromotionPlan.update.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('changed', {
        code: 'P2025',
        clientVersion: 'test',
      }),
    );
    await expect(
      service.updateDetails('user-1', row.id, {
        title: row.title,
        targets: payload.targets,
        partnerPostSource: 'PROMO',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('saves an edited custom partner post without changing placements', async () => {
    const { service, prisma, row } = setup();
    prisma.crossPromotionPlan.findFirst.mockResolvedValueOnce({ ...row, revision: 3, status: 'SCHEDULED' });
    const partnerPublicationPost = { title: '', text: 'Changed', imageUrls: [], buttonRows: [] };
    await service.updateDetails('user-1', row.id, { title: row.title, partnerPublicationPost });
    const [update] = prisma.crossPromotionPlan.update.mock.calls[0];
    expect(update.where).toMatchObject({ revision: 3 });
    expect(update.data).toMatchObject({ publicationPost: { ...row.publicationPost, partnerPublicationPost } });
    expect(update.data).not.toHaveProperty('placementPostIds');
  });

  it('refuses to erase a saved custom partner post', async () => {
    const { service, prisma, row } = setup();
    prisma.crossPromotionPlan.findFirst.mockResolvedValueOnce({ ...row, revision: 3, status: 'SCHEDULED' });
    await expect(service.updateDetails('user-1', row.id, {
      title: row.title, partnerPublicationPost: { title: '', text: '', imageUrls: [], buttonRows: [] },
    })).rejects.toThrow('Partner post is empty');
    expect(prisma.crossPromotionPlan.update).not.toHaveBeenCalled();
  });

  it('allows a direct exchange without partner channels or promo targets', async () => {
    const { service, prisma } = setup();
    prisma.telegramChannel.findMany.mockImplementation(
      ({ select }: { select?: Record<string, unknown> }) =>
        select?.adminLinks
          ? [{ id: 'publisher-1', adminLinks: [{ id: 'admin-1' }] }]
          : [{ id: 'publisher-1', currentSubscribersCount: 1000 }],
    );

    await expect(
      service.validateForScheduling('user-1', {
        ...payload,
        targets: [],
      }),
    ).resolves.toBeUndefined();
  });

  it('refreshes the exact tracking link without applying the channel history cutoff', async () => {
    const registration = {
      register: jest.fn().mockResolvedValue({ id: 'link-1' }),
    };
    const service = new CrossPromotionPlansService(
      {
        crossPromotionPlan: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'plan-1',
            workspaceId: 'workspace-1',
            targets: payload.targets,
          }),
          findFirstOrThrow: jest
            .fn()
            .mockResolvedValue({ id: 'plan-1', workspaceId: 'workspace-1' }),
        },
        telegramInviteLink: {
          findMany: jest
            .fn()
            .mockResolvedValue([
              { telegramChannelId: 'target-1', url: 'https://t.me/+tracked' },
            ]),
        },
      } as never,
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
      { shape: jest.fn().mockResolvedValue({ id: 'plan-1' }) } as never,
      registration as never,
      { resolve: jest.fn() } as never,
    );

    await service.refreshInviteLinkData('user-1', 'plan-1');

    expect(registration.register).toHaveBeenCalledWith(
      'user-1',
      'target-1',
      'https://t.me/+tracked',
    );
  });

  it('updates completed placement configuration without changing its measured boundary', async () => {
    const { service, prisma } = setup();
    prisma.crossPromotionPlan.findFirst.mockResolvedValueOnce({
      id: 'plan-1',
      status: 'COMPLETED',
      scheduledAt: new Date('2026-09-15T08:00:00.000Z'),
    });

    await service.updateCompleted('user-1', 'plan-1', {
      ...payload,
      trackingEndsAt: '2026-09-17T08:00:00.000Z',
      publicationPost: {
        ...payload.publicationPost,
        publisherPlacements: [
          {
            telegramChannelId: 'publisher-1',
            scheduledAt: payload.scheduledAt,
            deleteAt: '2026-09-17T08:00:00.000Z',
          },
        ],
      },
    });

    expect(prisma.crossPromotionPlan.update).toHaveBeenCalledWith(
      expect.objectContaining({
        // Jest asymmetric matchers deliberately cross the untyped mock boundary.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({
          status: 'COMPLETED',
          nextDueAt: null,
          trackingEndsAt: new Date('2026-09-17T08:00:00.000Z'),
        }),
      }),
    );
    expect(
      prisma.crossPromotionPlan.update.mock.calls[0][0].data,
    ).not.toHaveProperty('partnerChannelIds');
  });

  it('keeps historical partner channels when editing a legacy custom placement', async () => {
    const { service, prisma } = setup();
    prisma.crossPromotionPlan.findFirst.mockResolvedValueOnce({
      id: 'plan-1',
      status: 'COMPLETED',
      partnerChannelIds: ['legacy-partner'],
      scheduledAt: new Date(payload.scheduledAt),
    });
    await service.updateCompleted('user-1', 'plan-1', {
      ...payload,
      targets: [
        {
          telegramChannelId: 'target-1',
          promoId: null,
          inviteLinkId: 'link-1',
        },
      ],
    });
    expect(
      prisma.crossPromotionPlan.update.mock.calls[0][0].data,
    ).not.toHaveProperty('partnerChannelIds');
  });

  it('rejects historical metadata activation for a draft with no publications', async () => {
    const { service, prisma } = setup();
    prisma.crossPromotionPlan.findFirst.mockResolvedValueOnce({
      id: 'plan-1',
      status: 'ACTIVE',
      scheduledAt: new Date('2026-09-15T08:00:00.000Z'),
      placementPostIds: [],
      baselineTargetCounters: [],
    });

    await expect(
      service.updateCompleted('user-1', 'plan-1', payload),
    ).rejects.toThrow('has no scheduled posts');

    expect(prisma.crossPromotionPlan.update).not.toHaveBeenCalled();
  });

  it('keeps an edited historical placement active until its scheduled deletion', async () => {
    const { service, prisma } = setup();
    const deleteAt = new Date(Date.now() + 48 * 3_600_000).toISOString();
    prisma.crossPromotionPlan.findFirst.mockResolvedValueOnce({
      id: 'plan-1',
      status: 'COMPLETED',
      scheduledAt: new Date('2026-09-15T08:00:00.000Z'),
      baselineTargetCounters: [],
      placementPostIds: [],
    });

    await service.updateCompleted('user-1', 'plan-1', {
      ...payload,
      publicationPost: {
        ...payload.publicationPost,
        publisherPlacements: [
          {
            telegramChannelId: 'publisher-1',
            scheduledAt: payload.scheduledAt,
            deleteAt,
          },
        ],
      },
    });

    expect(prisma.crossPromotionPlan.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'ACTIVE',
          nextDueAt: new Date(deleteAt),
        }),
      }),
    );
  });

  it('re-bases a dedicated link when a corrected partner placement predates the link', async () => {
    const { service, prisma } = setup();
    prisma.crossPromotionPlan.findFirst.mockResolvedValueOnce({
      id: 'plan-1',
      status: 'COMPLETED',
      scheduledAt: new Date('2026-09-15T08:00:00.000Z'),
      baselineTargetCounters: [
        { inviteLinkId: 'link-1', joinedCount: 10, requestedCount: 12 },
      ],
    });
    prisma.telegramInviteLink.findMany.mockImplementationOnce(() => [
      {
        id: 'link-1',
        telegramChannelId: 'target-1',
        joinedCount: 10,
        requestedCount: 12,
        createdAt: new Date('2026-09-13T18:31:00.000Z'),
      },
    ]);

    await service.updateCompleted('user-1', 'plan-1', {
      ...payload,
      publicationPost: {
        ...payload.publicationPost,
        partnerPlacements: [
          {
            telegramChannelId: 'partner-1',
            scheduledAt: '2026-09-13T15:06:00.000Z',
          },
        ],
      },
    });

    expect(prisma.crossPromotionPlan.update).toHaveBeenCalledWith(
      expect.objectContaining({
        // Jest asymmetric matchers are intentionally dynamic at this assertion boundary.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({
          baselineTargetCounters: [
            { inviteLinkId: 'link-1', joinedCount: 0, requestedCount: 0 },
          ],
        }),
      }),
    );
  });

  it('captures tracking baselines and returns observable joins and donor losses', async () => {
    const { service, prisma } = setup();
    const notify = jest.spyOn(
      scheduledTaskWakeNotifier,
      'notifyScheduledTaskDueWorkChanged',
    );
    const result = await service.create('user-1', payload);
    expect(prisma.crossPromotionPlan.create).toHaveBeenCalledWith(
      expect.objectContaining({
        // Jest asymmetric matchers are intentionally dynamic at this assertion boundary.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({
          workspaceId: 'workspace-1',
          baselineTargetCounters: [
            { inviteLinkId: 'link-1', joinedCount: 10, requestedCount: 2 },
          ],
          baselinePublisherSubscribers: [
            { telegramChannelId: 'publisher-1', subscribersCount: 1000 },
          ],
        }),
      }),
    );
    expect(result.targetResults[0].joinedCount).toBe(4);
    expect(result.targetResults[0].requestedCount).toBe(1);
    expect(result.targetResults[0].inviteLinkTotalJoinedCount).toBe(14);
    expect(result.targetResults[0].inviteLinkTotalRequestedCount).toBe(3);
    expect(result.publisherResults[0].subscribersLost).toBe(5);
    expect(result.iconPresentation).toEqual(
      expect.objectContaining({ type: 'unicode', value: '🤝' }),
    );
    expect(result.partnerResults).toEqual([
      {
        telegramChannelId: 'partner-1',
        title: 'Partner',
        photoUrl: null,
      },
    ]);
    expect(notify).toHaveBeenCalledWith('mutual_promotion.lifecycle');
  });

  it('rejects channels outside the current workspace', async () => {
    const { service, prisma } = setup();
    prisma.telegramChannel.findMany.mockResolvedValueOnce([
      { id: 'publisher-1', adminLinks: [{ id: 'admin-1' }] },
    ]);
    await expect(service.create('user-1', payload)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('allows scheduling my side before a direct mutual partner is known', async () => {
    const { service, prisma } = setup();
    prisma.telegramChannel.findMany.mockResolvedValueOnce([
      { id: 'publisher-1', adminLinks: [{ id: 'admin-1' }] },
      { id: 'target-1', adminLinks: [] },
    ]);
    await expect(service.create('user-1', payload)).resolves.toEqual(
      expect.objectContaining({ id: 'plan-1' }),
    );
    expect(
      prisma.crossPromotionPlan.create.mock.calls[0][0].data.partnerChannelIds,
    ).toEqual([]);
  });

  it('links the mutual promotion to a workspace CRM client', async () => {
    const { service, prisma } = setup();
    const result = await service.create('user-1', {
      ...payload,
      advertiserId: 'advertiser-1',
    });

    expect(prisma.telegramAdvertiser.findFirst).toHaveBeenCalledWith({
      where: { id: 'advertiser-1', workspaceId: 'workspace-1' },
      select: { id: true },
    });
    expect(prisma.crossPromotionPlan.create).toHaveBeenCalledWith(
      expect.objectContaining({
        // Jest asymmetric matchers are intentionally dynamic at this assertion boundary.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({ advertiserId: 'advertiser-1' }),
      }),
    );
    expect(result.advertiser).toEqual({
      id: 'advertiser-1',
      displayName: 'Partner client',
      telegramUsername: '@partner',
      photoUrl: 'https://cdn.example/client.jpg',
    });
  });

  it('rejects a CRM client from another workspace', async () => {
    const { service, prisma } = setup();
    prisma.telegramAdvertiser.findFirst.mockResolvedValueOnce(null);

    await expect(
      service.create('user-1', {
        ...payload,
        advertiserId: 'outside-advertiser',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('ends tracking for an earlier placement when the same channel is promoted again', async () => {
    const { service, prisma } = setup();
    prisma.crossPromotionPlan.findMany.mockResolvedValueOnce([
      {
        id: 'previous-plan',
        targets: [
          {
            telegramChannelId: 'target-1',
            promoId: 'older-promo',
            inviteLinkId: 'older-link',
          },
        ],
      },
      {
        id: 'unrelated-plan',
        targets: [
          {
            telegramChannelId: 'another-target',
            promoId: 'another-promo',
            inviteLinkId: 'another-link',
          },
        ],
      },
    ]);

    await service.create('user-1', payload);

    expect(prisma.crossPromotionPlan.updateMany).toHaveBeenCalledWith({
      where: { workspaceId: 'workspace-1', id: { in: ['previous-plan'] } },
      data: {
        trackingEndsAt: new Date(payload.scheduledAt),
        status: 'COMPLETED',
      },
    });
  });

  it('deletes an unscheduled draft inside the current workspace', async () => {
    const { service, prisma } = setup();

    await expect(service.remove('user-1', 'plan-1')).resolves.toEqual({
      id: 'plan-1',
    });
    expect(prisma.crossPromotionPlan.findFirst).toHaveBeenCalledWith({
      where: { id: 'plan-1', workspaceId: 'workspace-1' },
      select: { id: true, workspaceId: true, placementPostIds: true },
    });
    expect(prisma.crossPromotionPlan.deleteMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'plan-1' }),
    });
  });

  it('removes linked managed posts before deleting a plan', async () => {
    const { service, prisma } = setup();
    prisma.crossPromotionPlan.findFirst.mockResolvedValueOnce({
      id: 'plan-1',
      placementPostIds: [
        { telegramChannelId: 'publisher-1', managedPostId: 'post-1' },
      ],
    });

    await expect(service.remove('user-1', 'plan-1')).resolves.toEqual({
      id: 'plan-1',
    });
    expect(prisma.telegramManagedPost.deleteMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        workspaceId: 'workspace-1',
        id: { in: ['post-1'] },
        NOT: expect.objectContaining({
          OR: expect.arrayContaining([{ status: 'PUBLISHING' }]),
        }),
      }),
    });
  });

  it('retains the plan when a publication is claimed before cancellation', async () => {
    const { service, prisma } = setup();
    prisma.crossPromotionPlan.findFirst.mockResolvedValueOnce({
      id: 'plan-1',
      placementPostIds: [
        { telegramChannelId: 'publisher-1', managedPostId: 'post-1' },
      ],
    });
    prisma.telegramManagedPost.findFirst.mockResolvedValueOnce({
      id: 'post-1',
    });

    await expect(service.remove('user-1', 'plan-1')).rejects.toThrow(
      'still in progress',
    );
    expect(prisma.crossPromotionPlan.deleteMany).not.toHaveBeenCalled();
  });

  it('returns grouped placements when a future scheduled promotion is edited', async () => {
    const { service, prisma } = setup();
    prisma.telegramManagedPost.findMany.mockResolvedValueOnce([
      { id: 'post-1' },
    ]);
    prisma.crossPromotionPlan.findFirst.mockResolvedValueOnce({
      id: 'plan-1',
      status: 'SCHEDULED',
      scheduledAt: new Date(Date.now() + 60_000),
      placementPostIds: [
        {
          telegramChannelId: 'publisher-1',
          managedPostId: 'post-1',
          postGroupId: 'group-1',
        },
      ],
    });

    await expect(
      service.placementsForReschedule('user-1', 'plan-1'),
    ).resolves.toEqual([
      {
        telegramChannelId: 'publisher-1',
        managedPostId: 'post-1',
        postGroupId: 'group-1',
      },
    ]);
  });

  it('allows an active promotion to be replaced', async () => {
    const { service, prisma } = setup();
    prisma.crossPromotionPlan.findFirst.mockResolvedValueOnce({
      id: 'plan-1',
      status: 'SCHEDULED',
      scheduledAt: new Date(Date.now() - 60_000),
      placementPostIds: [],
    });

    await expect(
      service.placementsForReschedule('user-1', 'plan-1'),
    ).resolves.toEqual([]);
  });

  it('combines historical direct exchanges without deleting their managed posts', async () => {
    const { service, prisma } = setup();
    const historical = {
      id: 'plan-1',
      workspaceId: 'workspace-1',
      advertiserId: 'advertiser-1',
      kind: 'DIRECT_MUTUAL',
      status: 'COMPLETED',
      title: 'Partner',
      publisherChannelIds: ['publisher-1'],
      partnerChannelIds: ['partner-1'],
      targets: payload.targets,
      publicationPost: {
        ...payload.publicationPost,
        publisherPlacements: [
          {
            telegramChannelId: 'publisher-1',
            scheduledAt: '2020-01-01T08:00:00.000Z',
          },
        ],
      },
      scheduledAt: new Date('2020-01-01T08:00:00.000Z'),
      trackingEndsAt: new Date('2020-01-02T08:00:00.000Z'),
      nextDueAt: null,
      placementPostIds: [
        { telegramChannelId: 'publisher-1', managedPostId: 'post-1' },
      ],
      baselineTargetCounters: [],
      baselinePublisherSubscribers: [],
      createdByUserId: 'user-1',
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const second = {
      ...historical,
      id: 'plan-2',
      placementPostIds: [
        { telegramChannelId: 'publisher-1', managedPostId: 'post-2' },
      ],
    };
    prisma.crossPromotionPlan.findFirst
      .mockResolvedValueOnce(historical)
      .mockResolvedValueOnce(second);
    prisma.crossPromotionPlan.update.mockResolvedValue({
      ...historical,
      placementPostIds: [
        ...historical.placementPostIds,
        ...second.placementPostIds,
      ],
    });

    await service.mergeHistorical('user-1', 'plan-1', 'plan-2');

    expect(prisma.telegramManagedPost.deleteMany).not.toHaveBeenCalled();
    expect(prisma.crossPromotionPlan.delete).toHaveBeenCalledWith({
      where: { id: 'plan-2' },
    });
    expect(prisma.crossPromotionPlan.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          placementPostIds: expect.arrayContaining([
            expect.objectContaining({ managedPostId: 'post-1' }),
            expect.objectContaining({ managedPostId: 'post-2' }),
          ]),
        }),
      }),
    );
  });
});
