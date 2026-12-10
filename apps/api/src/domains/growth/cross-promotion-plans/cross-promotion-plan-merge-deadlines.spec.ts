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
async function combinedPlan() {
  const plans = [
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
    crossPromotionPlan: {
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

/** The lifecycle wake for one plan row: which posts it deletes. */
async function deletedBy(plan: Record<string, unknown>) {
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
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      telegramManagedPost: {
        findMany: jest.fn().mockResolvedValue(managedPosts),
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
    const publications = (
      plan.publicationPost as { publisherPublications: unknown[] }
    ).publisherPublications;
    let saved: Record<string, unknown> = {};
    const prisma = {
      crossPromotionPlan: {
        findFirst: jest.fn().mockResolvedValue(plan),
        update: jest.fn(({ data }: { data: Record<string, unknown> }) => {
          saved = { ...plan, ...data };
          return Promise.resolve(saved);
        }),
      },
      telegramManagedPost: {
        findMany: jest.fn(({ where }: { where: { id: { in: string[] } } }) =>
          Promise.resolve(
            managedPosts.filter(
              (post) =>
                where.id.in.includes(post.id) && post.status !== 'PUBLISHED',
            ),
          ),
        ),
      },
    };

    // The editor sends the same publications in another order.
    await service(prisma).updateCompleted('user-1', 'plan-1', {
      kind: 'DIRECT_MUTUAL',
      title: 'plan-1',
      publisherChannelIds: ['publisher-1', 'publisher-2'],
      partnerChannelIds: [],
      targets: [],
      scheduledAt: at(-120 * minute),
      publicationPost: {
        ...content,
        publisherPublications: [...publications].reverse(),
      },
    } as never);

    await expect(deletedBy(saved)).resolves.toEqual(['post-sent']);
  });
});
