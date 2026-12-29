import { CrossPromotionPlanLifecycleService } from './cross-promotion-plan-lifecycle.service';
import { CrossPromotionPlansService } from './cross-promotion-plans.service';

jest.mock('./cross-promotion-plan-input', () => ({
  ...jest.requireActual<object>('./cross-promotion-plan-input'),
  validatePlanInput: jest.fn().mockResolvedValue({
    links: [],
    publisherChannelIds: ['publisher-1', 'publisher-2'],
    partnerChannelIds: [],
  }),
}));

const minute = 60_000;
const now = new Date('2026-12-10T12:00:00.000Z');
const at = (offset: number) => new Date(now.getTime() + offset).toISOString();
const content = { title: 'Partner post', text: 'Partner content' };

/** A legacy plan: placements without publication ids, links without ids. */
const legacyPlan = (
  id: string,
  placements: Array<{
    telegramChannelId: string;
    scheduledAt: string;
    deleteAt?: string;
  }>,
  links: Array<{ telegramChannelId: string; managedPostId: string }>,
) => ({
  id,
  workspaceId: 'workspace-1',
  createdByUserId: 'user-1',
  title: id,
  kind: 'DIRECT_MUTUAL',
  status: 'COMPLETED',
  advertiserId: 'partner-1',
  scheduledAt: new Date(placements[0].scheduledAt),
  trackingEndsAt: null,
  publisherChannelIds: [
    ...new Set(placements.map((item) => item.telegramChannelId)),
  ],
  partnerChannelIds: [],
  targets: [],
  baselineTargetCounters: [],
  baselinePublisherSubscribers: [],
  publicationPost: { ...content, publisherPlacements: placements },
  placementPostIds: links,
  revision: 1,
  updatedAt: new Date(1),
});

/**
 * Two legacy plans with the same partner share channel publisher-1. The second
 * one still has a scheduled post there, due later than the first post's
 * deadline, which has already passed.
 */
async function combinedPlan(
  given?: Array<Record<string, unknown> & { id: string }>,
) {
  const plans = given ?? [
    legacyPlan(
      'plan-1',
      [
        {
          telegramChannelId: 'publisher-1',
          scheduledAt: at(-120 * minute),
          deleteAt: at(-minute),
        },
      ],
      [{ telegramChannelId: 'publisher-1', managedPostId: 'post-sent' }],
    ),
    legacyPlan(
      'plan-2',
      [
        { telegramChannelId: 'publisher-2', scheduledAt: at(-90 * minute) },
        {
          telegramChannelId: 'publisher-1',
          scheduledAt: at(60 * minute),
          deleteAt: at(180 * minute),
        },
      ],
      [
        { telegramChannelId: 'publisher-2', managedPostId: 'post-other' },
        { telegramChannelId: 'publisher-1', managedPostId: 'post-scheduled' },
      ],
    ),
  ];
  let combined: Record<string, unknown> = {};
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(0),
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'plan' }]),
    crossPromotionPlan: {
      findFirst: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(plans.find((item) => item.id === where.id)),
      ),
      update: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        combined = { ...plans[0], ...data };
        return Promise.resolve(combined);
      }),
      delete: jest.fn(() => Promise.resolve()),
    },
  };
  await service({
    crossPromotionPlan: {
      findFirst: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(plans.find((item) => item.id === where.id)),
      ),
    },
    $transaction: (run: (client: typeof tx) => unknown) => run(tx),
  }).mergeHistorical('user-1', 'plan-1', 'plan-2');
  return combined;
}

const service = (prisma: unknown) =>
  new CrossPromotionPlansService(
    prisma as never,
    {
      resolveWorkspaceIdForUser: () => Promise.resolve('workspace-1'),
    } as never,
    { shape: (_: string, row: unknown) => Promise.resolve(row) } as never,
    {} as never,
    {} as never,
  );

const managedPosts = [
  {
    id: 'post-sent',
    status: 'PUBLISHED',
    scheduledAt: new Date(at(-120 * minute)),
  },
  {
    id: 'post-other',
    status: 'PUBLISHED',
    scheduledAt: new Date(at(-90 * minute)),
  },
  {
    id: 'post-scheduled',
    status: 'SCHEDULED',
    scheduledAt: new Date(at(60 * minute)),
  },
].map((post) => ({
  ...post,
  telegramChannelId: 'publisher-1',
  telegramRemoteStatus: 'NONE',
  publishedAt: null,
  telegramMessageUrls: [],
  telegramIdLastCheckedAt: null,
}));

/** What the last lifecycle wake wrote to the plan row (status, next wake). */
let planWrite: Record<string, unknown> = {};

/** The lifecycle wake for one plan row: which posts it deletes. */
async function deletedBy(
  plan: Record<string, unknown>,
  posts: Array<Record<string, unknown>> = managedPosts,
) {
  const remoteDeletion = {
    deletePublishedManagedPosts: jest.fn(
      ({ managedPostIds }: { managedPostIds: string[] }) =>
        Promise.resolve({
          failed: 0,
          results: managedPostIds.map((postId) => ({ postId, success: true })),
        }),
    ),
  };
  const lifecycle = new CrossPromotionPlanLifecycleService(
    {
      crossPromotionPlan: {
        findMany: jest.fn().mockResolvedValue([
          {
            ...plan,
            status: 'ACTIVE',
            nextDueAt: new Date(now),
            botPublicationConfirmedAt: now,
          },
        ]),
        updateMany: jest.fn(({ data }: { data: Record<string, unknown> }) => {
          planWrite = data;
          return Promise.resolve({ count: 1 });
        }),
      },
      telegramManagedPost: {
        findMany: jest.fn().mockResolvedValue(posts),
      },
    } as never,
    remoteDeletion as never,
    { sendPublicationConfirmation: jest.fn() } as never,
  );
  await lifecycle.processDueActions(now);
  return remoteDeletion.deletePublishedManagedPosts.mock.calls.flatMap(
    ([call]) => call.managedPostIds,
  );
}

/** A save of the combined plan through updateCompleted: the row it writes. */
async function saved(
  plan: Record<string, unknown>,
  publisherPublications: unknown[],
  posts: Array<{ id: string; status: string }> = managedPosts,
) {
  let written: Record<string, unknown> = {};
  const prisma = {
    crossPromotionPlan: {
      findFirst: jest.fn().mockResolvedValue(plan),
      update: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        written = { ...plan, ...data };
        return Promise.resolve(written);
      }),
    },
    telegramManagedPost: {
      findMany: jest.fn(({ where }: { where: { id: { in: string[] } } }) =>
        Promise.resolve(
          posts.filter(
            (post) =>
              where.id.in.includes(post.id) && post.status !== 'PUBLISHED',
          ),
        ),
      ),
    },
  };
  await service(prisma).updateCompleted('user-1', 'plan-1', {
    kind: 'DIRECT_MUTUAL',
    title: 'plan-1',
    publisherChannelIds: ['publisher-1', 'publisher-2'],
    partnerChannelIds: [],
    targets: [],
    scheduledAt: at(-120 * minute),
    publicationPost: { ...content, publisherPublications },
  } as never);
  return written;
}

const publicationsOf = (plan: Record<string, unknown>) =>
  (plan.publicationPost as { publisherPublications: Array<{ id: string }> })
    .publisherPublications;

describe('combined history plans keep each post on its own deadline', () => {
  beforeAll(() =>
    jest.useFakeTimers({ now, doNotFake: ['nextTick', 'setImmediate'] }),
  );
  afterAll(() => jest.useRealTimers());

  it('never cancels the scheduled post at the first plan’s deadline', async () => {
    const plan = await combinedPlan();

    await expect(deletedBy(plan)).resolves.toEqual(['post-sent']);
  });

  it('keeps the binding when a save reorders the combined publications', async () => {
    const plan = await combinedPlan();
    // The editor sends the same publications in another order.
    const written = await saved(plan, [...publicationsOf(plan)].reverse());

    await expect(deletedBy(written)).resolves.toEqual(['post-sent']);
  });

  it('never deletes an album whose slot a save removed, beside a slot in the same minute', async () => {
    // Two named publications on one channel at the same minute; only the
    // second one has a deadline, which has passed.
    const named = (
      id: string,
      publicationId: string,
      postId: string,
      deleteAt?: string,
    ) => ({
      ...legacyPlan(
        id,
        [{ telegramChannelId: 'publisher-1', scheduledAt: at(-120 * minute) }],
        [],
      ),
      publicationPost: {
        ...content,
        publisherPublications: [
          {
            id: publicationId,
            post: content,
            placements: [
              {
                telegramChannelId: 'publisher-1',
                scheduledAt: at(-120 * minute),
                deleteAt,
              },
            ],
          },
        ],
      },
      placementPostIds: [
        {
          telegramChannelId: 'publisher-1',
          managedPostId: postId,
          publicationId,
        },
      ],
    });
    const plan = await combinedPlan([
      named('plan-1', 'a', 'post-a'),
      named('plan-2', 'b', 'post-b', at(-minute)),
    ]);
    const posts = ['post-a', 'post-b'].map((id) => ({
      ...managedPosts[0],
      id,
      scheduledAt: new Date(at(-120 * minute)),
    }));

    // A save removes the first publication (both posts are already out).
    const written = await saved(
      plan,
      publicationsOf(plan).filter((item) => item.id !== 'plan-1:a'),
      posts,
    );

    // Only the post bound to the remaining slot meets its own deadline.
    await expect(deletedBy(written, posts)).resolves.toEqual(['post-b']);
  });

  it('never hands a post that has not gone out to deletion', async () => {
    // Telegram holds the post 25 seconds after the slot, whose deadline passed.
    const plan = {
      ...legacyPlan(
        'plan-1',
        [{ telegramChannelId: 'publisher-1', scheduledAt: at(-minute) }],
        [],
      ),
      publicationPost: {
        ...content,
        publisherPublications: [
          {
            id: 'a',
            post: content,
            placements: [
              {
                telegramChannelId: 'publisher-1',
                scheduledAt: at(-minute),
                deleteAt: at(-30_000),
              },
            ],
          },
        ],
      },
      placementPostIds: [
        {
          telegramChannelId: 'publisher-1',
          managedPostId: 'post-late',
          publicationId: 'a',
        },
      ],
    };
    const posts = [
      {
        ...managedPosts[2],
        id: 'post-late',
        scheduledAt: new Date(now.getTime() + 25_000),
      },
    ];

    await expect(deletedBy(plan, posts)).resolves.toEqual([]);
  });

  it('deletes nothing for links a combined plan could not name', async () => {
    // Combined before names were kept: unnamed links on a channel with two slots.
    const plan = await combinedPlan();
    const unnamed = {
      ...plan,
      placementPostIds: (
        plan.placementPostIds as Array<Record<string, unknown>>
      ).map((link) => ({ ...link, publicationId: undefined })),
    };

    await expect(deletedBy(unnamed)).resolves.toEqual([]);
  });

  it('records no binding a save could later mistake for proof', async () => {
    // Combined before names were kept: an album without a deadline and a
    // neighbour whose deadline has passed share a channel, both already out.
    const plan = await combinedPlan([
      legacyPlan(
        'plan-1',
        [{ telegramChannelId: 'publisher-1', scheduledAt: at(-120 * minute) }],
        [{ telegramChannelId: 'publisher-1', managedPostId: 'post-album' }],
      ),
      legacyPlan(
        'plan-2',
        [
          {
            telegramChannelId: 'publisher-1',
            scheduledAt: at(-90 * minute),
            deleteAt: at(-minute),
          },
        ],
        [{ telegramChannelId: 'publisher-1', managedPostId: 'post-neighbour' }],
      ),
    ]);
    const unnamed = {
      ...plan,
      placementPostIds: (
        plan.placementPostIds as Array<Record<string, unknown>>
      ).map((link) => ({ ...link, publicationId: undefined })),
    };
    const posts = ['post-album', 'post-neighbour'].map((id) => ({
      ...managedPosts[0],
      id,
    }));

    // A save removes the album's publication, leaving one slot on the channel.
    const written = await saved(
      unnamed,
      publicationsOf(unnamed).filter(
        (item) => item.id !== 'plan-1:publisherPublications:1',
      ),
      posts,
    );

    // Neither post inherits the remaining slot's deadline, now or later.
    expect(
      (written.placementPostIds as Array<{ publicationId?: string }>).map(
        (link) => link.publicationId,
      ),
    ).toEqual(['unbound', 'unbound']);
    await expect(deletedBy(written, posts)).resolves.toEqual([]);
  });

  it('never gives an oldest-format plan another plan’s deadline when combined', async () => {
    // The second plan predates placements: only channel ids and a time.
    const oldest = {
      ...legacyPlan(
        'plan-2',
        [{ telegramChannelId: 'publisher-1', scheduledAt: at(-90 * minute) }],
        [{ telegramChannelId: 'publisher-1', managedPostId: 'post-other' }],
      ),
      publicationPost: { ...content },
    };
    const plan = await combinedPlan([
      legacyPlan(
        'plan-1',
        [
          {
            telegramChannelId: 'publisher-1',
            scheduledAt: at(-120 * minute),
            deleteAt: at(-minute),
          },
        ],
        [{ telegramChannelId: 'publisher-1', managedPostId: 'post-sent' }],
      ),
      oldest,
    ]);

    await expect(deletedBy(plan)).resolves.toEqual(['post-sent']);
  });

  it('deletes a second post that shares the deadline once it has gone out', async () => {
    const shared = at(-minute);
    const plan = {
      ...legacyPlan(
        'plan-1',
        [{ telegramChannelId: 'publisher-1', scheduledAt: at(-30 * minute) }],
        [],
      ),
      publicationPost: {
        ...content,
        publisherPublications: ['a', 'b'].map((id) => ({
          id,
          post: content,
          placements: [
            {
              telegramChannelId: `publisher-${id}`,
              scheduledAt: at(-30 * minute),
              deleteAt: shared,
            },
          ],
        })),
      },
      placementPostIds: ['a', 'b'].map((id) => ({
        telegramChannelId: `publisher-${id}`,
        managedPostId: `post-${id}`,
        publicationId: id,
      })),
    };
    const first = {
      ...managedPosts[0],
      id: 'post-a',
      telegramChannelId: 'publisher-a',
    };
    // Telegram holds the second one 25 seconds later.
    const second = {
      ...managedPosts[2],
      id: 'post-b',
      telegramChannelId: 'publisher-b',
      scheduledAt: new Date(now.getTime() + 25_000),
    };

    await expect(deletedBy(plan, [first, second])).resolves.toEqual(['post-a']);
    // Not completed: the plan wakes for the second post.
    expect(planWrite).toMatchObject({
      status: 'ACTIVE',
      nextDueAt: new Date(now.getTime() + 60_000),
    });

    await expect(
      deletedBy(plan, [
        { ...first, telegramRemoteStatus: 'AUTO_DELETED' },
        { ...second, status: 'PUBLISHED' },
      ]),
    ).resolves.toEqual(['post-a', 'post-b']);
  });

  const inAMinute = new Date(now.getTime() + 60_000);
  const later = new Date(now.getTime() + 10 * minute);
  it.each([
    ['being sent', { status: 'PUBLISHING' }, inAMinute],
    [
      'failed with a retry planned',
      { status: 'FAILED', deliveryNextAttemptAt: new Date(now) },
      inAMinute,
    ],
    // Telegram holds it later than the deadline: wake at its own time.
    ['scheduled later', { status: 'SCHEDULED', scheduledAt: later }, later],
    [
      'failed for good',
      { status: 'FAILED', deliveryNextAttemptAt: null },
      null,
    ],
  ])(
    'keeps waking for a due post %s only while it may still go out',
    async (_, state, wakes) => {
      const plan = {
        ...legacyPlan(
          'plan-1',
          [{ telegramChannelId: 'publisher-1', scheduledAt: at(-30 * minute) }],
          [],
        ),
        publicationPost: {
          ...content,
          publisherPublications: [
            {
              id: 'a',
              post: content,
              placements: [
                {
                  telegramChannelId: 'publisher-1',
                  scheduledAt: at(-30 * minute),
                  deleteAt: at(-minute),
                },
              ],
            },
            // A post already out without a deadline: the plan is active.
            {
              id: 'z',
              post: content,
              placements: [
                {
                  telegramChannelId: 'publisher-2',
                  scheduledAt: at(-30 * minute),
                },
              ],
            },
          ],
        },
        placementPostIds: [
          {
            telegramChannelId: 'publisher-1',
            managedPostId: 'post-a',
            publicationId: 'a',
          },
          {
            telegramChannelId: 'publisher-2',
            managedPostId: 'post-z',
            publicationId: 'z',
          },
        ],
      };
      const post = {
        ...managedPosts[0],
        id: 'post-a',
        scheduledAt: new Date(at(-30 * minute)),
        ...state,
      };
      const sibling = {
        ...managedPosts[0],
        id: 'post-z',
        telegramChannelId: 'publisher-2',
      };

      await expect(deletedBy(plan, [post, sibling])).resolves.toEqual([]);
      expect(planWrite.nextDueAt).toEqual(wakes);
    },
  );
});
