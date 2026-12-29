import type { WorkspaceJobRunContext } from '../../operations/workspace-jobs/workspace-job-registry.service';
import type { ScheduledPost } from './cross-promotion-placement-input';
import type { CrossPromotionPlanPlacementStore } from './cross-promotion-plan-placement.store';
import {
  CrossPromotionPublicationNowJob,
  publicationStore,
  type PublicationNowPayload,
} from './cross-promotion-publication-now-job';
import {
  CrossPromotionScheduleJob,
  type CrossPromotionScheduleJobPorts,
} from './cross-promotion-schedule-job';
import { publicationsChanged } from './cross-promotion-publication-update';
import type { CreateCrossPromotionPlanDto } from './dto';

const NOW = '2026-12-29T10:00:00.000Z';
const LATER = '2100-01-02T10:00:00.000Z';
const CHANNELS = ['channel-1', 'channel-2'];

const publication = (id: string, text: string, scheduledAt = LATER) => ({
  id,
  post: { title: id, text },
  placements: CHANNELS.map((telegramChannelId) => ({
    telegramChannelId,
    scheduledAt,
  })),
});
const link = (publicationId: string, channel: string, id: string) => ({
  telegramChannelId: channel,
  managedPostId: id,
  publicationId,
});
const stopped = new Error('process stopped');

/** A started plan with two partner posts, both published in two channels. */
function world() {
  const plan = {
    status: 'SCHEDULED',
    revision: 1,
    lastError: 'old' as string | null,
    publicationPost: {
      title: 'Post',
      publisherPublications: [
        publication('pub-1', 'old copy'),
        publication('pub-2', 'neighbour'),
      ],
    },
    placementPostIds: [
      link('pub-1', 'channel-1', 'old-1'),
      link('pub-1', 'channel-2', 'old-2'),
      link('pub-2', 'channel-1', 'other-1'),
    ] as ScheduledPost[],
  };
  const posts = new Map(
    ['old-1', 'old-2', 'other-1'].map((id) => [
      id,
      { status: 'PUBLISHED', gone: false },
    ]),
  );
  const payload: PublicationNowPayload = {
    publicationId: 'pub-1',
    dto: {
      title: 'Promotion',
      publisherChannelIds: CHANNELS,
      targets: [],
      scheduledAt: NOW,
      publicationPost: {
        title: 'Post',
        publisherPublications: [publication('pub-1', 'new copy', NOW)],
      },
    } as unknown as CreateCrossPromotionPlanDto,
    base: {},
    previousPostIds: ['old-1', 'old-2'],
  };
  const prisma = {
    crossPromotionPlan: {
      findFirst: () => Promise.resolve(JSON.parse(JSON.stringify(plan)) as typeof plan),
      updateMany: ({
        where,
        data,
      }: {
        where: { revision: number };
        data: object;
      }) => {
        if (where.revision !== plan.revision)
          return Promise.resolve({ count: 0 });
        Object.assign(plan, data, { revision: plan.revision + 1 });
        return Promise.resolve({ count: 1 });
      },
    },
    telegramManagedPost: {
      count: ({ where }: { where: { id: { in: string[] } } }) =>
        Promise.resolve(
          where.id.in.filter((id) => posts.get(id)?.status === 'PUBLISHED')
            .length,
        ),
    },
  };
  const existing = () =>
    plan.placementPostIds.filter((item) => posts.has(item.managedPostId));
  const base = {
    channelSummaries: (_workspace: string, ids: string[]) =>
      Promise.resolve(ids.map((id) => ({ id, title: id }))),
    schedulingState: () =>
      Promise.resolve({
        status: plan.status,
        dto: {},
        saved: [...plan.placementPostIds],
        placements: existing(),
        statusById: new Map(
          [...posts].map(([id, post]) => [id, post.status] as const),
        ),
      }),
  } as unknown as CrossPromotionPlanPlacementStore;
  const cleanupState = () =>
    Promise.resolve({
      status: plan.status,
      revision: plan.revision,
      placements: existing(),
      remotePostIds: [...posts]
        .filter(([, post]) => post.status === 'PUBLISHED')
        .map(([id]) => id),
      cancelledPostIds: [] as string[],
      inFlightPostIds: [] as string[],
    });
  const deletePublishedManagedPosts = jest.fn(
    ({ managedPostIds }: { managedPostIds: string[] }) => {
      for (const id of managedPostIds) posts.get(id)!.gone = true;
      return Promise.resolve({ failed: 0 });
    },
  );
  const publishManagedPostNow = jest.fn(
    (_user: string, _channel: string, id: string) => {
      posts.get(id)!.status = 'PUBLISHED';
      return Promise.resolve({});
    },
  );
  const keyed = new Map<string, string>();
  const createManagedPost = jest.fn(
    async (
      _user: string,
      channel: string,
      _dto: { text: string },
      options: {
        sourceKey: string;
        onCreated: (tx: object, id: string) => Promise<void>;
      },
    ) => {
      const id = `new-${channel}`;
      expect(keyed.has(options.sourceKey)).toBe(false);
      posts.set(id, { status: 'DRAFT', gone: false });
      await options.onCreated(prisma, id);
      keyed.set(options.sourceKey, id);
      return { id, status: 'DRAFT' };
    },
  );
  const telegram = {
    createManagedPost,
    publishManagedPostNow,
    deleteManagedPost: jest.fn(),
  };
  const scheduleJob = new CrossPromotionScheduleJob(
    ...([{}, {}, {}, {}, {}] as unknown as ConstructorParameters<
      typeof CrossPromotionScheduleJob
    >),
  );
  const job = new CrossPromotionPublicationNowJob(
    ...([{}, {}, {}, {}, {}] as unknown as ConstructorParameters<
      typeof CrossPromotionPublicationNowJob
    >),
  );
  const superseded = jest.fn(() => Promise.resolve(false));
  const context = {
    job: {
      id: 'job-1',
      workspaceId: 'workspace-1',
      actorUserId: 'user-1',
      subjectId: 'plan-1',
      payload,
    },
    checkpoint: jest.fn(() => Promise.resolve()),
    progress: jest.fn(() => Promise.resolve()),
  } as unknown as WorkspaceJobRunContext;
  const run = () =>
    job.run(context, {
      store: { cleanupState } as never,
      remoteDeletion: { deletePublishedManagedPosts } as never,
      posts: telegram as never,
      superseded,
      publish: (inner) =>
        scheduleJob.run(inner, {
          mode: 'PUBLISH_NOW',
          notifyScheduled: jest.fn(),
          validate: () => Promise.resolve(),
          groups: {
            ensureMutualPromotionGroup: () => Promise.resolve({ id: 'group' }),
          },
          posts: telegram,
          store: publicationStore(prisma as never, base, payload),
        } as unknown as CrossPromotionScheduleJobPorts),
    });
  return {
    run,
    plan,
    prisma,
    posts,
    payload,
    context,
    superseded,
    telegram,
    deletePublishedManagedPosts,
  };
}

describe('CrossPromotionPublicationNowJob', () => {
  it('replaces one partner post in every channel and leaves the other alone', async () => {
    const { run, plan, deletePublishedManagedPosts, telegram } = world();

    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });

    expect(deletePublishedManagedPosts).toHaveBeenCalledWith({
      workspaceId: 'workspace-1',
      managedPostIds: ['old-1', 'old-2'],
    });
    expect(telegram.publishManagedPostNow).toHaveBeenCalledTimes(2);
    expect(plan.placementPostIds).toEqual([
      link('pub-2', 'channel-1', 'other-1'),
      expect.objectContaining(link('pub-1', 'channel-1', 'new-channel-1')),
      expect.objectContaining(link('pub-1', 'channel-2', 'new-channel-2')),
    ]);
    expect(plan.publicationPost.publisherPublications).toEqual([
      publication('pub-1', 'new copy', NOW),
      publication('pub-2', 'neighbour'),
    ]);
    expect(plan).toMatchObject({ status: 'ACTIVE', lastError: null });
  });

  it('continues after a stop without a second message in the first channel', async () => {
    const { run, telegram, context, plan } = world();
    let steps = 0;
    (context.checkpoint as jest.Mock).mockImplementation(() => {
      steps += 1;
      // The removal, the first channel, then the process is gone.
      return steps === 3 ? Promise.reject(stopped) : Promise.resolve();
    });

    await expect(run()).rejects.toBe(stopped);
    expect(telegram.publishManagedPostNow).toHaveBeenCalledTimes(1);

    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(
      telegram.publishManagedPostNow.mock.calls.map(([, channel]) => channel),
    ).toEqual(CHANNELS);
    expect(plan.status).toBe('ACTIVE');
  });

  it('names the channel Telegram refused and never sends to it again', async () => {
    const { run, telegram, plan, posts } = world();
    telegram.publishManagedPostNow.mockImplementationOnce(
      (_user: string, _channel: string, id: string) => {
        // As the sender leaves it: whether the message is out is a person's to check.
        posts.get(id)!.status = 'FAILED';
        return Promise.reject(new Error('flood'));
      },
    );

    await expect(run()).resolves.toMatchObject({
      status: 'PARTIAL',
      failures: [
        {
          stepKey: 'pub-1:channel-1',
          channel: { id: 'channel-1' },
          retryable: false,
        },
      ],
    });
    // One channel is out: the promotion runs.
    expect(plan.status).toBe('ACTIVE');

    await expect(run()).resolves.toMatchObject({
      status: 'PARTIAL',
      failures: [{ error: { code: 'CROSS_PROMOTION_PLACEMENT_NEEDS_CHECK' } }],
    });
    expect(telegram.publishManagedPostNow).toHaveBeenCalledTimes(2);
  });

  it('finishes on a repeat the channel whose post was not created', async () => {
    const { run, telegram } = world();
    telegram.createManagedPost.mockRejectedValueOnce(new Error('database'));

    await expect(run()).resolves.toMatchObject({
      status: 'PARTIAL',
      failures: [{ stepKey: 'pub-1:channel-1', retryable: true }],
    });
    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(telegram.publishManagedPostNow).toHaveBeenCalledTimes(2);
  });

  it.each(['RESCHEDULING', 'CANCELLED'])(
    'removes nothing from a plan that is %s',
    async (status) => {
      const { run, plan, deletePublishedManagedPosts } = world();
      plan.status = status;

      await expect(run()).resolves.toMatchObject({
        status: 'FAILED',
        errorCode: 'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
      });
      expect(deletePublishedManagedPosts).not.toHaveBeenCalled();
    },
  );

  it('sends nothing while Telegram has not confirmed the removal', async () => {
    const { run, telegram, deletePublishedManagedPosts, plan } = world();
    deletePublishedManagedPosts.mockResolvedValueOnce({ failed: 1 });

    await expect(run()).resolves.toMatchObject({
      status: 'FAILED',
      errorCode: 'CROSS_PROMOTION_CLEANUP_FAILED',
    });
    expect(telegram.createManagedPost).not.toHaveBeenCalled();
    expect(plan.status).toBe('SCHEDULED');
  });

  it('removes nothing once the partner post was changed by somebody else', async () => {
    const { run, superseded, deletePublishedManagedPosts } = world();
    superseded.mockResolvedValueOnce(true);

    await expect(run()).resolves.toMatchObject({
      status: 'FAILED',
      errorCode: 'CROSS_PROMOTION_PUBLICATION_UPDATE_SUPERSEDED',
    });
    expect(deletePublishedManagedPosts).not.toHaveBeenCalled();
  });

  it('takes the newer plan when its title is saved during the link', async () => {
    const { run, plan, prisma } = world();
    const write = prisma.crossPromotionPlan.updateMany;
    prisma.crossPromotionPlan.updateMany = (input) => {
      prisma.crossPromotionPlan.updateMany = write;
      plan.revision += 1;
      return write(input);
    };

    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(plan.placementPostIds).toHaveLength(3);
  });
});

describe('publicationsChanged', () => {
  const { payload } = world();
  const base = { 'pub-1': '{"id":"pub-1","post":"old"}' };
  it.each([
    ['as admitted', { id: 'pub-1', post: 'old' }, false],
    ['as the job saves it', publication('pub-1', 'new copy', NOW), false],
    ['by somebody else', { id: 'pub-1', post: 'third' }, true],
  ])('stored %s', (_name, stored, changed) => {
    expect(publicationsChanged([stored], ['pub-1'], base, payload.dto)).toBe(
      changed,
    );
  });
});
