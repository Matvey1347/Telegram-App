import { Test } from '@nestjs/testing';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceJobRegistry } from '../../operations/workspace-jobs/workspace-job-registry.service';
import type { ScheduledPost } from './cross-promotion-placement-input';
import { CrossPromotionPlanReadService } from './cross-promotion-plan-read.service';
import { CrossPromotionPublicationPostResolverService } from './cross-promotion-publication-post-resolver.service';
import {
  CrossPromotionScheduleJob,
  type CrossPromotionScheduleJobPorts,
} from './cross-promotion-schedule-job';
import type { CreateCrossPromotionPlanDto } from './dto';

type Post = { id: string; channelId: string; status: string; key?: string };

/** Publishing at once: the plan's time may already be now or in the past. */
function world(statuses: Record<string, string> = {}) {
  const dto = {
    kind: 'OWN_CHANNELS',
    title: 'Promotion',
    publisherChannelIds: ['channel-1', 'channel-2'],
    partnerChannelIds: [],
    targets: [],
    publicationPost: { title: 'Post', text: 'Text' },
    scheduledAt: '2000-01-01T10:00:00.000Z',
  } as unknown as CreateCrossPromotionPlanDto;
  const posts: Post[] = [];
  let placements: ScheduledPost[] = [];
  const known = (id: string) => posts.find((post) => post.id === id);
  for (const [channelId, status] of Object.entries(statuses)) {
    posts.push({ id: `old-${channelId}`, channelId, status });
    placements.push({
      telegramChannelId: channelId,
      managedPostId: `old-${channelId}`,
      postGroupId: 'group-1',
    });
  }
  const view = () => ({
    status: 'DRAFT',
    dto,
    saved: [...placements],
    placements: [...placements],
    statusById: new Map(
      placements.map(({ managedPostId }) => [
        managedPostId,
        known(managedPostId)!.status,
      ]),
    ),
  });
  const createManagedPost = jest.fn(
    async (
      _user: string,
      channelId: string,
      _dto: unknown,
      options: {
        sourceKey?: string;
        onCreated?: (tx: object, id: string) => Promise<void>;
      },
    ) => {
      const post: Post = {
        id: `post-${posts.length + 1}`,
        channelId,
        status: 'DRAFT',
        key: options.sourceKey,
      };
      posts.push(post);
      await options.onCreated?.({}, post.id);
      return post;
    },
  );
  const publishManagedPostNow = jest.fn(
    (_user: string, _channel: string, postId: string) => {
      known(postId)!.status = 'PUBLISHED';
      return Promise.resolve({});
    },
  );
  const scheduleManagedPost = jest.fn();
  const notifyScheduled = jest.fn();
  const ports = {
    mode: 'PUBLISH_NOW',
    notifyScheduled,
    validate: () => Promise.resolve(null),
    groups: {
      ensureMutualPromotionGroup: () => Promise.resolve({ id: 'group-1' }),
    },
    posts: {
      createManagedPost,
      publishManagedPostNow,
      scheduleManagedPost,
      deleteManagedPost: jest.fn(),
    },
    store: {
      schedulingState: () => Promise.resolve(view()),
      holdsDraft: () => Promise.resolve(true),
      saveDraftPlacements: (
        _workspace: string,
        _id: string,
        saved: { placements: ScheduledPost[] },
      ) => {
        placements = [...saved.placements];
        return Promise.resolve(true);
      },
      channelSummaries: (_workspace: string, ids: string[]) =>
        Promise.resolve(ids.map((id) => ({ id, title: id }))),
    },
  } as unknown as CrossPromotionScheduleJobPorts;
  const job = new CrossPromotionScheduleJob(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const run = () =>
    job.run(
      {
        job: {
          id: 'job-1',
          workspaceId: 'workspace-1',
          actorUserId: 'user-1',
          subjectType: 'CROSS_PROMOTION_PLAN',
          subjectId: 'plan-1',
          payload: null,
          progressTotal: 2,
          deadlineAt: null,
          attemptCount: 1,
        },
        checkpoint: () => Promise.resolve(),
        progress: () => Promise.resolve(),
      },
      ports,
    );
  return {
    posts,
    run,
    createManagedPost,
    publishManagedPostNow,
    scheduleManagedPost,
    notifyScheduled,
  };
}

describe('CrossPromotionScheduleJob in publish-now mode', () => {
  it('publishes one post per channel at once, never schedules or confirms', async () => {
    const w = world();

    await expect(w.run()).resolves.toEqual({ status: 'SUCCEEDED' });

    expect(w.posts.map((post) => `${post.channelId}:${post.status}`)).toEqual([
      'channel-1:PUBLISHED',
      'channel-2:PUBLISHED',
    ]);
    expect(w.posts.map((post) => post.key)).toEqual([
      'job-1:undefined:channel-1',
      'job-1:undefined:channel-2',
    ]);
    expect(w.scheduleManagedPost).not.toHaveBeenCalled();
    expect(w.notifyScheduled).not.toHaveBeenCalled();
  });

  it('sends only the missing channel when run again', async () => {
    const w = world({ 'channel-1': 'PUBLISHED' });

    await expect(w.run()).resolves.toEqual({ status: 'SUCCEEDED' });

    expect(w.publishManagedPostNow).toHaveBeenCalledTimes(1);
    expect(w.publishManagedPostNow).toHaveBeenCalledWith(
      'user-1',
      'channel-2',
      expect.any(String),
      {},
    );
  });

  it('never sends again a post that failed or is being published', async () => {
    const w = world({ 'channel-1': 'FAILED', 'channel-2': 'PUBLISHING' });

    const result = await w.run();

    expect(w.publishManagedPostNow).not.toHaveBeenCalled();
    expect(w.createManagedPost).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      status: 'PARTIAL',
      failures: [
        expect.objectContaining({
          stepKey: 'undefined:channel-1',
          retryable: false,
          error: expect.objectContaining({
            code: 'CROSS_PROMOTION_PLACEMENT_NEEDS_CHECK',
          }),
        }),
      ],
    });
  });

  it('registers the kind next to the scheduling kind', async () => {
    const module = await Test.createTestingModule({
      providers: [
        CrossPromotionScheduleJob,
        WorkspaceJobRegistry,
        { provide: PrismaService, useValue: {} },
        { provide: CrossPromotionPlanReadService, useValue: {} },
        { provide: CrossPromotionPublicationPostResolverService, useValue: {} },
      ],
    }).compile();
    await module.init();

    expect(
      module.get(WorkspaceJobRegistry).get('cross_promotion.publish_now'),
    ).toBeDefined();
  });
});
