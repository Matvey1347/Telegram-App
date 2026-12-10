import { CrossPromotionPlanLifecycleService } from './cross-promotion-plan-lifecycle.service';
import { CrossPromotionPlanReadService } from './cross-promotion-plan-read.service';
import { withObservedPublisherTimes } from './cross-promotion-observed-times';

const hour = 3_600_000;
const now = new Date('2026-09-16T10:00:00.000Z');
const iso = (offset: number) => new Date(now.getTime() + offset).toISOString();
const content = {
  title: 'Promotion',
  text: 'Post',
  imageUrls: [],
  buttonRows: [],
};

/** One slot configured 24 h ago with a 24 h window: due for deletion now. */
const plan = {
  id: 'plan-1',
  workspaceId: 'workspace-1',
  status: 'ACTIVE',
  nextDueAt: now,
  trackingEndsAt: null,
  publicationPost: {
    ...content,
    publisherPublications: [
      {
        id: 'first',
        post: content,
        placements: [
          {
            telegramChannelId: 'channel-1',
            scheduledAt: iso(-24 * hour),
            deleteAt: iso(0),
          },
        ],
      },
    ],
  },
  placementPostIds: [
    {
      telegramChannelId: 'channel-1',
      managedPostId: 'post-1',
      publicationId: 'first',
    },
  ],
};

const managed = (overrides: Record<string, unknown>) => ({
  id: 'post-1',
  telegramChannelId: 'channel-1',
  status: 'SCHEDULED',
  telegramRemoteStatus: 'SCHEDULED',
  deliveryClaimOwner: null,
  scheduledAt: new Date(iso(-24 * hour)),
  publishedAt: null,
  telegramMessageUrls: [],
  telegramIdLastCheckedAt: null,
  ...overrides,
});

function lifecycle(post: Record<string, unknown>, due: object = plan) {
  const prisma = {
    crossPromotionPlan: {
      findMany: jest.fn().mockResolvedValue([due]),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    telegramManagedPost: { findMany: jest.fn().mockResolvedValue([post]) },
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
  const lastUpdate = () =>
    (
      prisma.crossPromotionPlan.update.mock.calls.at(-1) as [
        { data: { status?: string; nextDueAt?: Date | null } },
      ]
    )[0].data;
  return {
    run: () => service.processDueActions(now),
    remoteDeletion,
    lastUpdate,
  };
}

describe('plan deadlines follow the real time of each Telegram post', () => {
  it('does not delete a post that was moved later on its old deadline', async () => {
    // Telegram accepted a move to +2 h, but the plan write was lost.
    const { run, remoteDeletion, lastUpdate } = lifecycle(
      managed({ scheduledAt: new Date(iso(2 * hour)) }),
    );

    await run();

    expect(remoteDeletion.deletePublishedManagedPosts).not.toHaveBeenCalled();
    expect(lastUpdate().status).not.toBe('COMPLETED');
  });

  it.each([
    ['a move is still running', { deliveryClaimOwner: 'move:1' }],
    ['the Telegram time is unproven', { telegramRemoteStatus: 'UNKNOWN' }],
    [
      'it is being sent',
      { status: 'PUBLISHING', deliveryClaimOwner: 'dispatch:1' },
    ],
  ])('does not delete a due post while %s', async (_, overrides) => {
    const { run, remoteDeletion, lastUpdate } = lifecycle(managed(overrides));

    await run();

    expect(remoteDeletion.deletePublishedManagedPosts).not.toHaveBeenCalled();
    expect(lastUpdate().status).not.toBe('COMPLETED');
  });

  it('checks an unproven post again later instead of forgetting it', async () => {
    // FAILED posts are outside the 45 s publication-confirmation wake.
    // The partner side already started, so the plan has no 1-minute wake.
    const active = {
      ...plan,
      publicationPost: {
        ...plan.publicationPost,
        partnerPlacements: [
          { telegramChannelId: 'partner-1', scheduledAt: iso(-24 * hour) },
        ],
      },
    };
    const { run, lastUpdate } = lifecycle(
      managed({ status: 'FAILED', telegramRemoteStatus: 'UNKNOWN' }),
      active,
    );

    await run();

    expect(lastUpdate().nextDueAt).toEqual(new Date(iso(5 * 60_000)));
  });

  it('still deletes a published post when its window ends', async () => {
    const { run, remoteDeletion } = lifecycle(
      managed({
        status: 'PUBLISHED',
        telegramRemoteStatus: 'PUBLISHED',
        deliveryClaimOwner: 'x',
      }),
    );

    await run();

    expect(remoteDeletion.deletePublishedManagedPosts).toHaveBeenCalledWith({
      workspaceId: 'workspace-1',
      managedPostIds: ['post-1'],
    });
  });

  it('shows an unpublished slot at the time its Telegram post really has', async () => {
    const posts = [
      managed({ scheduledAt: new Date(iso(2 * hour)), telegramMessageIds: [] }),
    ];
    const empty = { findMany: jest.fn().mockResolvedValue([]) };
    const read = new CrossPromotionPlanReadService({
      telegramChannel: empty,
      promo: empty,
      telegramInviteLink: empty,
      telegramInviteLinkSnapshot: empty,
      telegramChannelAudienceSnapshot: empty,
      telegramManagedPost: { findMany: jest.fn().mockResolvedValue(posts) },
      telegramPost: empty,
    } as never);

    const shaped = await read.shape('workspace-1', {
      ...plan,
      createdByUserId: 'user-1',
      kind: 'OWN_CHANNELS',
      title: 'Own channels',
      advertiserId: null,
      publisherChannelIds: ['channel-1'],
      partnerChannelIds: [],
      targets: [],
      scheduledAt: new Date(iso(-24 * hour)),
      baselineTargetCounters: [],
      baselinePublisherSubscribers: [],
      createdAt: now,
      updatedAt: now,
    } as never);

    expect(
      shaped.publicationPost.publisherPublications?.[0].placements[0],
    ).toMatchObject({
      scheduledAt: iso(2 * hour),
      deleteAt: iso(26 * hour),
    });
  });

  it('keeps the configured time for a published post or a link it cannot attribute', () => {
    const slot = (id: string) => ({
      id,
      post: content,
      placements: [{ telegramChannelId: 'channel-1', scheduledAt: iso(hour) }],
    });
    const post = { ...content, publisherPublications: [slot('a'), slot('b')] };
    const moved = new Map([
      ['post-1', managed({ scheduledAt: new Date(iso(3 * hour)) })],
    ]);

    // An old link without a publication id matches both slots: unprovable.
    expect(
      withObservedPublisherTimes(
        post,
        [{ telegramChannelId: 'channel-1', managedPostId: 'post-1' }],
        moved,
      ),
    ).toEqual(post);
    const published = new Map([
      [
        'post-1',
        managed({ status: 'PUBLISHED', scheduledAt: new Date(iso(3 * hour)) }),
      ],
    ]);
    expect(
      withObservedPublisherTimes(
        post,
        [
          {
            telegramChannelId: 'channel-1',
            managedPostId: 'post-1',
            publicationId: 'a',
          },
        ],
        published,
      ),
    ).toEqual(post);
  });
});
