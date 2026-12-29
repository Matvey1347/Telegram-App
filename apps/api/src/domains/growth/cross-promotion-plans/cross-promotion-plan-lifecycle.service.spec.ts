import { CrossPromotionPlanLifecycleService } from './cross-promotion-plan-lifecycle.service';
import * as scheduledTaskWakeNotifier from '../../../common/scheduled-task-wake-notifier';

const duePlan = {
  id: 'plan-1',
  workspaceId: 'workspace-1',
  status: 'SCHEDULED',
  revision: 7,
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

const whereUnchanged = {
  id: 'plan-1',
  revision: 7,
  status: { in: ['SCHEDULED', 'ACTIVE'] },
};

describe('CrossPromotionPlanLifecycleService', () => {
  afterEach(() => jest.restoreAllMocks());

  it('starts a promotion with explicit own debt and no partner time without polling forever', async () => {
    const target = {
      telegramChannelId: 'target',
      promoId: 'promo',
      inviteLinkId: 'link',
    };
    const plan = {
      ...duePlan,
      kind: 'DIRECT_MUTUAL',
      deferredOwnOnly: true,
      targets: [target],
      scheduledAt: new Date('2026-09-16T10:00:00Z'),
      placementPostIds: [],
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
    const prisma = {
      crossPromotionPlan: {
        findMany: jest.fn().mockResolvedValue([plan]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      crossPromotionPendingPlacement: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ id: 'debt', planId: 'plan-1' }]),
      },
    };
    const service = new CrossPromotionPlanLifecycleService(
      prisma as never,
      {} as never,
      {} as never,
    );
    await service.processDueActions(new Date('2026-09-16T10:01:00Z'));
    expect(prisma.crossPromotionPlan.updateMany).toHaveBeenCalledWith({
      where: whereUnchanged,
      data: { status: 'ACTIVE', nextDueAt: null, lastError: null },
    });
    prisma.crossPromotionPlan.updateMany.mockClear();
    plan.deferredOwnOnly = false;
    await service.processDueActions(new Date('2026-09-16T10:01:00Z'));
    expect(prisma.crossPromotionPlan.updateMany).toHaveBeenCalledWith({
      where: whereUnchanged,
      data: {
        status: 'SCHEDULED',
        nextDueAt: new Date('2026-09-16T10:02:00Z'),
        lastError: null,
      },
    });
  });

  it('keeps an active promotion and its next publication time when a debt closes during a lifecycle pass', async () => {
    const now = new Date('2026-09-16T10:01:00Z');
    const future = new Date('2026-09-17T16:00:00Z');
    const target = {
      telegramChannelId: 'target',
      promoId: 'promo',
      inviteLinkId: 'link',
    };
    const old = {
      ...duePlan,
      status: 'ACTIVE',
      kind: 'DIRECT_MUTUAL',
      deferredOwnOnly: true,
      targets: [target],
      scheduledAt: new Date('2026-09-16T10:00:00Z'),
      placementPostIds: [],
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
    const updated = {
      ...old,
      revision: 8,
      placementPostIds: [
        {
          managedPostId: 'post',
          telegramChannelId: 'own',
          publicationId: 'debt',
        },
      ],
      publicationPost: {
        ...old.publicationPost,
        text: 'Own',
        publisherPublications: [
          {
            id: 'debt',
            post: { text: 'Own' },
            placements: [
              {
                telegramChannelId: 'own',
                scheduledAt: future.toISOString(),
                deleteAt: '2026-09-18T16:00:00Z',
              },
            ],
          },
        ],
      },
    };
    const prisma = {
      crossPromotionPlan: {
        findMany: jest.fn().mockResolvedValue([old]),
        findFirst: jest.fn().mockResolvedValue(updated),
        updateMany: jest
          .fn()
          .mockResolvedValueOnce({ count: 0 })
          .mockResolvedValueOnce({ count: 1 }),
      },
      crossPromotionPendingPlacement: {
        findFirst: jest.fn().mockResolvedValue({ id: 'debt' }),
        findMany: jest
          .fn()
          .mockResolvedValue([{ id: 'debt', planId: 'plan-1' }]),
      },
      telegramManagedPost: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'post',
            status: 'SCHEDULED',
            telegramRemoteStatus: 'NONE',
            scheduledAt: future,
          },
        ]),
      },
    };
    const service = new CrossPromotionPlanLifecycleService(
      prisma as never,
      {} as never,
      {} as never,
    );
    await service.processDueActions(now);
    expect(prisma.crossPromotionPlan.updateMany).toHaveBeenLastCalledWith({
      where: { ...whereUnchanged, revision: 8 },
      data: { status: 'ACTIVE', nextDueAt: future, lastError: null },
    });
  });

  it.each([
    'moved own post',
    'future partner time',
    'failed retry',
    'confirmation already sent',
  ])(
    'keeps the active promotion and the real next wake after %s',
    async (scenario) => {
      const now = new Date('2026-09-16T10:00:00Z');
      const future = new Date('2026-09-16T15:00:00Z');
      const retry = new Date('2026-09-16T14:00:00Z');
      const failed = scenario === 'failed retry';
      const target = {
        telegramChannelId: 'target',
        promoId: 'promo',
        inviteLinkId: 'link',
      };
      const ownSlot = {
        telegramChannelId: 'own',
        scheduledAt: failed ? '2026-09-16T09:00:00Z' : future.toISOString(),
        deleteAt: '2026-09-17T15:00:00Z',
      };
      const plan = {
        ...duePlan,
        status: 'ACTIVE',
        kind: 'DIRECT_MUTUAL',
        deferredOwnOnly: true,
        targets: [target],
        scheduledAt:
          scenario === 'moved own post'
            ? future
            : new Date('2026-09-16T09:00:00Z'),
        botPublicationConfirmedAt:
          scenario === 'confirmation already sent'
            ? new Date('2026-09-16T09:30:00Z')
            : null,
        placementPostIds: [
          {
            managedPostId: 'post',
            telegramChannelId: 'own',
            publicationId: 'debt',
          },
        ],
        publicationPost: {
          text: 'Own',
          publisherPublications: [
            { id: 'debt', post: { text: 'Own' }, placements: [ownSlot] },
          ],
          partnerPublications: [
            {
              id: 'partner',
              target,
              post: { text: 'Ready' },
              placements:
                scenario === 'future partner time'
                  ? [
                      {
                        telegramChannelId: 'target',
                        scheduledAt: future.toISOString(),
                      },
                    ]
                  : [],
            },
          ],
        },
      };
      const prisma = {
        crossPromotionPlan: {
          findMany: jest.fn().mockResolvedValue([plan]),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        telegramManagedPost: {
          findMany: jest
            .fn()
            .mockResolvedValue([
              {
                id: 'post',
                status: failed ? 'FAILED' : 'SCHEDULED',
                telegramRemoteStatus: 'NONE',
                scheduledAt: new Date(ownSlot.scheduledAt),
                deliveryNextAttemptAt: failed ? retry : null,
                telegramIdLastCheckedAt: null,
              },
            ]),
        },
      };
      const service = new CrossPromotionPlanLifecycleService(
        prisma as never,
        {} as never,
        {} as never,
      );
      await service.processDueActions(now);
      expect(prisma.crossPromotionPlan.updateMany).toHaveBeenCalledWith({
        where: whereUnchanged,
        data: {
          status: 'ACTIVE',
          nextDueAt: failed ? retry : future,
          lastError: null,
        },
      });
    },
  );

  it('signals the scheduler after lifecycle work so an external caller can rearm it', async () => {
    const notify = jest.spyOn(
      scheduledTaskWakeNotifier,
      'notifyScheduledTaskDueWorkChanged',
    );
    const prisma = {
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
      crossPromotionPlan: {
        findMany: jest.fn().mockResolvedValue([plan]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        updateManyAndReturn: jest.fn().mockResolvedValue([{ revision: 7 }]),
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
      where: whereUnchanged,
      data: { status: 'ACTIVE', nextDueAt: null, lastError: null },
    });
  });

  it('deletes a due Telegram post and completes its plan', async () => {
    const prisma = {
      crossPromotionPlan: {
        findMany: jest.fn().mockResolvedValue([duePlan]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        updateManyAndReturn: jest.fn().mockResolvedValue([{ revision: 7 }]),
      },
      telegramManagedPost: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ id: 'post-1', status: 'PUBLISHED' }]),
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
      stillDue: expect.any(Function) as unknown,
    });
    expect(prisma.crossPromotionPlan.updateMany).toHaveBeenCalledWith({
      where: whereUnchanged,
      data: {
        status: 'COMPLETED',
        nextDueAt: null,
        trackingEndsAt: new Date('2026-09-16T10:00:00.000Z'),
        lastError: null,
      },
    });
  });

  it('keeps a failed Telegram deletion visible and retries it', async () => {
    const now = new Date('2026-09-16T10:00:00.000Z');
    const prisma = {
      crossPromotionPlan: {
        findMany: jest.fn().mockResolvedValue([duePlan]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        updateManyAndReturn: jest.fn().mockResolvedValue([{ revision: 7 }]),
      },
      telegramManagedPost: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ id: 'post-1', status: 'PUBLISHED' }]),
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
      where: whereUnchanged,
      data: {
        status: 'ACTIVE',
        nextDueAt: new Date(now.getTime() + 60_000),
        lastError: 'Telegram unavailable',
      },
    });
  });

  it('marks a plan active once a placement post is published before deletion is due', async () => {
    const plan = {
      ...duePlan,
      nextDueAt: new Date('2026-09-15T10:00:00.000Z'),
    };
    const prisma = {
      crossPromotionPlan: {
        findMany: jest.fn().mockResolvedValue([plan]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        updateManyAndReturn: jest.fn().mockResolvedValue([{ revision: 7 }]),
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
      where: whereUnchanged,
      data: {
        status: 'ACTIVE',
        nextDueAt: new Date('2026-09-16T10:00:00.000Z'),
        lastError: null,
      },
    });
  });

  it('keeps a native scheduled plan due until Telegram identity confirmation', async () => {
    const now = new Date('2026-09-15T10:01:00.000Z');
    const plan = {
      ...duePlan,
      nextDueAt: new Date('2026-09-15T10:00:00.000Z'),
    };
    const prisma = {
      crossPromotionPlan: {
        findMany: jest.fn().mockResolvedValue([plan]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        updateManyAndReturn: jest.fn().mockResolvedValue([{ revision: 7 }]),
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
      where: whereUnchanged,
      data: {
        status: 'SCHEDULED',
        nextDueAt: new Date('2026-09-15T10:01:15.000Z'),
        lastError: null,
      },
    });
  });

  it.each([
    ['never checked', null],
    ['checked long ago', new Date('2026-12-20T10:00:00.000Z')],
  ])(
    'sleeps until the second publication day while its post is %s',
    async (_label, telegramIdLastCheckedAt) => {
      const now = new Date('2026-12-23T09:00:00.000Z');
      const secondDay = '2026-12-24T08:10:00.000Z';
      const slot = (scheduledAt: string, deleteAt: string) => ({
        telegramChannelId: 'channel-1',
        scheduledAt,
        deleteAt,
      });
      const prisma = {
        crossPromotionPlan: {
          findMany: jest.fn().mockResolvedValue([
            {
              ...duePlan,
              publicationPost: {
                ...duePlan.publicationPost,
                publisherPlacements: undefined,
                publisherPublications: [
                  {
                    id: 'first',
                    placements: [slot('2026-12-23T08:10:00.000Z', secondDay)],
                  },
                  {
                    id: 'second',
                    placements: [slot(secondDay, '2026-12-25T08:10:00.000Z')],
                  },
                ],
              },
              placementPostIds: ['first', 'second'].map((publicationId) => ({
                telegramChannelId: 'channel-1',
                managedPostId: publicationId,
                publicationId,
              })),
            },
          ]),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          updateManyAndReturn: jest.fn().mockResolvedValue([{ revision: 7 }]),
        },
        telegramManagedPost: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'first',
              status: 'PUBLISHED',
              telegramRemoteStatus: 'PUBLISHED',
            },
            {
              id: 'second',
              status: 'SCHEDULED',
              scheduledAt: new Date(secondDay),
              telegramIdLastCheckedAt,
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
        where: whereUnchanged,
        data: {
          status: 'ACTIVE',
          nextDueAt: new Date(secondDay),
          lastError: null,
        },
      });
    },
  );

  it('returns for the confirmation when a deletion falls on the slot of the next post', async () => {
    const now = new Date('2026-12-24T08:10:00.000Z');
    const slot = (scheduledAt: string, deleteAt: string) => ({
      telegramChannelId: 'channel-1',
      scheduledAt,
      deleteAt,
    });
    const prisma = {
      crossPromotionPlan: {
        findMany: jest.fn().mockResolvedValue([
          {
            ...duePlan,
            publicationPost: {
              ...duePlan.publicationPost,
              publisherPlacements: undefined,
              publisherPublications: [
                {
                  id: 'first',
                  placements: [
                    slot('2026-12-23T08:10:00.000Z', now.toISOString()),
                  ],
                },
                {
                  id: 'second',
                  placements: [
                    slot(now.toISOString(), '2026-12-25T08:10:00.000Z'),
                  ],
                },
              ],
            },
            placementPostIds: ['first', 'second'].map((publicationId) => ({
              telegramChannelId: 'channel-1',
              managedPostId: publicationId,
              publicationId,
            })),
          },
        ]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        updateManyAndReturn: jest.fn().mockResolvedValue([{ revision: 7 }]),
      },
      telegramManagedPost: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'first', status: 'PUBLISHED' },
          { id: 'second', status: 'PUBLISHING', scheduledAt: now },
        ]),
      },
    };
    const service = new CrossPromotionPlanLifecycleService(
      prisma as never,
      {
        deletePublishedManagedPosts: jest
          .fn()
          .mockResolvedValue({ failed: 0, results: [] }),
      } as never,
      { sendPublicationConfirmation: jest.fn() } as never,
    );

    await service.processDueActions(now);

    expect(prisma.crossPromotionPlan.updateMany).toHaveBeenCalledWith({
      where: whereUnchanged,
      data: {
        status: 'ACTIVE',
        nextDueAt: new Date('2026-12-24T08:10:45.000Z'),
        lastError: null,
      },
    });
  });

  it.each([
    ['moved to an earlier time', { nextDueAt: 'moved' }],
    ['taken by a reschedule', { status: 'RESCHEDULING', nextDueAt: null }],
  ])(
    'keeps the plan as it is when it was %s during the pass',
    async (_label, change) => {
      const now = new Date('2026-09-15T10:01:00.000Z');
      // The row with its revision trigger: every write moves the revision.
      let row: Record<string, unknown> = {
        ...duePlan,
        botPublicationConfirmedAt: null,
      };
      const write = (data: object) => {
        row = { ...row, ...data, revision: (row.revision as number) + 1 };
      };
      type Write = {
        where: { revision: number; status: { in: string[] } };
        data: object;
      };
      const apply = ({ where, data }: Write) => {
        const matches =
          where.revision === row.revision &&
          where.status.in.includes(row.status as string);
        if (matches) write(data);
        return matches;
      };
      const service = new CrossPromotionPlanLifecycleService(
        {
          crossPromotionPlan: {
            findMany: jest.fn().mockResolvedValue([row]),
            findFirst: jest.fn().mockResolvedValue(null),
            updateMany: jest.fn((args: Write) =>
              Promise.resolve({ count: Number(apply(args)) }),
            ),
            updateManyAndReturn: jest.fn((args: Write) =>
              Promise.resolve(apply(args) ? [{ revision: row.revision }] : []),
            ),
          },
          telegramManagedPost: {
            findMany: jest
              .fn()
              .mockResolvedValue([{ id: 'post-1', status: 'PUBLISHED' }]),
          },
        } as never,
        { deletePublishedManagedPosts: jest.fn() } as never,
        {
          // The concurrent change lands after the confirmation was claimed.
          sendPublicationConfirmation: jest.fn(() =>
            Promise.resolve(write(change)),
          ),
        } as never,
      );

      await service.processDueActions(now);

      expect(row).toMatchObject(change);
      expect(row.botPublicationConfirmedAt).toEqual(now);
    },
  );

  it('still confirms and deletes when an edit lands before the first write', async () => {
    const now = new Date('2026-09-16T10:00:30.000Z');
    // The edit saved the plan with no future deletion, so nothing would wake it.
    const edited = { ...duePlan, revision: 8, nextDueAt: null };
    const where = { ...whereUnchanged, revision: 9 };
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const remoteDeletion = {
      deletePublishedManagedPosts: jest
        .fn()
        .mockResolvedValue({ failed: 0, results: [] }),
    };
    const sendPublicationConfirmation = jest.fn();
    const service = new CrossPromotionPlanLifecycleService(
      {
        crossPromotionPlan: {
          findMany: jest.fn().mockResolvedValue([duePlan]),
          findFirst: jest.fn().mockResolvedValue(edited),
          updateMany,
          updateManyAndReturn: jest.fn(
            (args: { where: { revision: number } }) =>
              Promise.resolve(
                args.where.revision === 8 ? [{ revision: 9 }] : [],
              ),
          ),
        },
        telegramManagedPost: {
          findMany: jest
            .fn()
            .mockResolvedValue([{ id: 'post-1', status: 'PUBLISHED' }]),
        },
      } as never,
      remoteDeletion as never,
      { sendPublicationConfirmation } as never,
    );

    await expect(service.processDueActions(now)).resolves.toMatchObject({
      completed: 1,
    });

    expect(sendPublicationConfirmation).toHaveBeenCalledTimes(1);
    expect(remoteDeletion.deletePublishedManagedPosts).toHaveBeenCalledTimes(1);
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
  });

  it('wakes for a deletion that comes before the next look at an unconfirmed post', async () => {
    const now = new Date('2026-09-16T09:59:40.000Z');
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const service = new CrossPromotionPlanLifecycleService(
      {
        crossPromotionPlan: {
          findMany: jest.fn().mockResolvedValue([duePlan]),
          updateMany,
        },
        telegramManagedPost: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'post-1',
              status: 'SCHEDULED',
              scheduledAt: new Date('2026-09-15T10:00:00.000Z'),
              telegramIdLastCheckedAt: null,
            },
          ]),
        },
      } as never,
      { deletePublishedManagedPosts: jest.fn() } as never,
      { sendPublicationConfirmation: jest.fn() } as never,
    );

    await service.processDueActions(now);

    expect(updateMany).toHaveBeenCalledWith({
      where: whereUnchanged,
      data: {
        status: 'SCHEDULED',
        nextDueAt: new Date('2026-09-16T10:00:00.000Z'),
        lastError: null,
      },
    });
  });

  it('marks a plan active when a partner placement reaches its scheduled time', async () => {
    const plan = {
      ...duePlan,
      placementPostIds: [],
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
      crossPromotionPlan: {
        findMany: jest.fn().mockResolvedValue([plan]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        updateManyAndReturn: jest.fn().mockResolvedValue([{ revision: 7 }]),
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
      where: whereUnchanged,
      data: {
        status: 'ACTIVE',
        nextDueAt: new Date('2026-09-16T10:00:00.000Z'),
        lastError: null,
      },
    });
  });

  describe('a placement post whose record is gone', () => {
    const now = new Date('2026-09-16T10:01:00.000Z');
    const slot = (telegramChannelId: string, deleteAt: string) => ({
      telegramChannelId,
      scheduledAt: '2026-09-15T10:00:00.000Z',
      deleteAt,
    });
    const setup = (
      managedPosts: Array<Record<string, unknown>>,
      deleteAt = '2026-09-16T10:00:00.000Z',
    ) => {
      const plan = {
        ...duePlan,
        status: 'ACTIVE',
        publicationPost: {
          ...duePlan.publicationPost,
          publisherPlacements: [
            slot('channel-1', deleteAt),
            slot('channel-2', deleteAt),
          ],
        },
        placementPostIds: [
          { telegramChannelId: 'channel-1', managedPostId: 'post-1' },
          { telegramChannelId: 'channel-2', managedPostId: 'post-gone' },
        ],
      };
      const prisma = {
        crossPromotionPlan: {
          findMany: jest.fn().mockResolvedValue([plan]),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          updateManyAndReturn: jest.fn().mockResolvedValue([{ revision: 7 }]),
        },
        telegramManagedPost: {
          findMany: jest.fn().mockResolvedValue(managedPosts),
        },
        telegramChannel: {
          findMany: jest
            .fn()
            .mockResolvedValue([{ id: 'channel-2', title: 'Psychology' }]),
        },
      };
      const remoteDeletion = {
        deletePublishedManagedPosts: jest
          .fn()
          .mockResolvedValue({ failed: 0, results: [] }),
      };
      const service = new CrossPromotionPlanLifecycleService(
        prisma as never,
        remoteDeletion as never,
        { sendPublicationConfirmation: jest.fn() } as never,
      );
      return { service, prisma, remoteDeletion };
    };
    const note = expect.stringMatching(
      /post-gone in «Psychology».*check the channel/i,
    ) as unknown as string;
    const published = {
      id: 'post-1',
      telegramChannelId: 'channel-1',
      status: 'PUBLISHED',
    };

    it('completes the plan once the other posts are deleted and names the missing one', async () => {
      const { service, prisma, remoteDeletion } = setup([published]);

      await expect(service.processDueActions(now)).resolves.toMatchObject({
        completed: 1,
        retried: 0,
      });
      expect(remoteDeletion.deletePublishedManagedPosts).toHaveBeenCalledWith({
        workspaceId: 'workspace-1',
        managedPostIds: ['post-1'],
        stillDue: expect.any(Function) as unknown,
      });
      expect(prisma.crossPromotionPlan.updateMany).toHaveBeenCalledWith({
        where: whereUnchanged,
        data: {
          status: 'COMPLETED',
          nextDueAt: null,
          trackingEndsAt: now,
          lastError: note,
        },
      });
    });

    it('completes a plan with no post record left instead of waking every minute', async () => {
      const { service, remoteDeletion } = setup([]);

      await expect(service.processDueActions(now)).resolves.toMatchObject({
        completed: 1,
        retried: 0,
      });
      expect(remoteDeletion.deletePublishedManagedPosts).not.toHaveBeenCalled();
    });

    it('keeps retrying a Telegram failure on an existing post', async () => {
      const { service, prisma, remoteDeletion } = setup([published]);
      remoteDeletion.deletePublishedManagedPosts.mockResolvedValue({
        failed: 1,
        results: [{ success: false, error: 'Telegram unavailable' }],
      });

      await expect(service.processDueActions(now)).resolves.toMatchObject({
        completed: 0,
        retried: 1,
      });
      expect(prisma.crossPromotionPlan.updateMany).toHaveBeenCalledWith({
        where: whereUnchanged,
        data: {
          status: 'ACTIVE',
          nextDueAt: new Date(now.getTime() + 60_000),
          lastError: 'Telegram unavailable',
        },
      });
    });

    it('stops waking when no record is left and nothing is to be deleted', async () => {
      const { service, prisma } = setup([]);
      const [plan] = (await prisma.crossPromotionPlan.findMany()) as Array<{
        publicationPost: {
          publisherPlacements: Array<{ deleteAt: string | null }>;
        };
      }>;
      plan.publicationPost.publisherPlacements.forEach((placement) => {
        placement.deleteAt = null;
      });

      await service.processDueActions(now);

      expect(prisma.crossPromotionPlan.updateMany).toHaveBeenCalledWith({
        where: whereUnchanged,
        data: expect.objectContaining({
          status: 'COMPLETED',
          nextDueAt: null,
          lastError: note,
        }) as unknown,
      });
    });

    it('does not complete before a post without auto-delete goes out', async () => {
      const { service, prisma, remoteDeletion } = setup([
        { ...published, status: 'SCHEDULED', telegramIdLastCheckedAt: null },
      ]);
      const [plan] = (await prisma.crossPromotionPlan.findMany()) as Array<{
        publicationPost: {
          publisherPlacements: Array<{ deleteAt: string | null }>;
        };
      }>;
      plan.publicationPost.publisherPlacements[0].deleteAt = null;

      await expect(service.processDueActions(now)).resolves.toMatchObject({
        completed: 0,
      });
      expect(remoteDeletion.deletePublishedManagedPosts).not.toHaveBeenCalled();
      expect(prisma.crossPromotionPlan.updateMany).toHaveBeenCalledWith({
        where: whereUnchanged,
        data: expect.objectContaining({
          status: 'SCHEDULED',
          nextDueAt: new Date(now.getTime() + 45_000),
          lastError: note,
        }) as unknown,
      });
    });

    it('keeps the note while waiting for a post that is not out yet', async () => {
      const { service, prisma, remoteDeletion } = setup([
        { ...published, status: 'SCHEDULED', telegramIdLastCheckedAt: null },
      ]);

      await service.processDueActions(now);

      expect(remoteDeletion.deletePublishedManagedPosts).not.toHaveBeenCalled();
      expect(prisma.crossPromotionPlan.updateMany).toHaveBeenCalledWith({
        where: whereUnchanged,
        data: expect.objectContaining({
          status: 'SCHEDULED',
          nextDueAt: new Date(now.getTime() + 45_000),
          lastError: note,
        }) as unknown,
      });
    });
  });
});
