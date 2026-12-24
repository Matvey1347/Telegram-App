import { BadRequestException } from '@nestjs/common';
import { WorkspaceJobStop } from '../../operations/workspace-jobs/workspace-job-registry.service';
import {
  CrossPromotionPublicationUpdateJob,
  type CrossPromotionPublicationUpdatePorts,
} from './cross-promotion-publication-update-job';
import type { CreateCrossPromotionPlanDto } from './dto';

const AT = '2100-01-02T10:00:00.000Z';
const CHANNELS = ['channel-1', 'channel-2'];

const dto = {
  kind: 'DIRECT_MUTUAL',
  title: 'Promotion',
  publisherChannelIds: CHANNELS,
  partnerChannelIds: [],
  targets: [],
  publicationPost: {
    title: 'Post',
    text: 'Text',
    publisherPublications: [
      {
        id: 'publication-1',
        post: { title: 'Partner', text: 'New copy' },
        placements: CHANNELS.map((telegramChannelId) => ({
          telegramChannelId,
          scheduledAt: AT,
        })),
      },
    ],
  },
  scheduledAt: AT,
} as unknown as CreateCrossPromotionPlanDto;

function setup() {
  const placements = CHANNELS.map((telegramChannelId, index) => ({
    telegramChannelId,
    managedPostId: `post-${index + 1}`,
    publicationId: 'publication-1',
  }));
  const ports = {
    store: {
      placementsForReschedule: jest.fn().mockResolvedValue(placements),
      publicationScheduleForUpdate: jest.fn().mockResolvedValue(
        CHANNELS.map((telegramChannelId) => ({
          telegramChannelId,
          scheduledAt: AT,
        })),
      ),
      managedPostsForPublicationUpdate: jest.fn().mockResolvedValue(
        placements.map(({ managedPostId, telegramChannelId }) => ({
          id: managedPostId,
          telegramChannelId,
        })),
      ),
      replacePublicationPlacements: jest.fn().mockResolvedValue({}),
      channelSummaries: jest.fn().mockResolvedValue([]),
    },
    posts: { updateManagedPost: jest.fn().mockResolvedValue({}) },
  };
  const context = {
    job: {
      id: 'job-1',
      workspaceId: 'w1',
      actorUserId: 'u1',
      subjectId: 'plan-1',
      payload: { publicationId: 'publication-1', dto },
    },
    checkpoint: jest.fn().mockResolvedValue(undefined),
    progress: jest.fn().mockResolvedValue(undefined),
  };
  const job = new CrossPromotionPublicationUpdateJob(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const run = () =>
    job.run(
      context as never,
      ports as unknown as CrossPromotionPublicationUpdatePorts,
    );
  return { run, ports, context };
}

describe('CrossPromotionPublicationUpdateJob', () => {
  it('edits the partner post in every channel, then saves the plan', async () => {
    const { run, ports, context } = setup();

    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });

    expect(ports.posts.updateManagedPost.mock.calls).toEqual(
      CHANNELS.map((channel, index) => [
        'u1',
        channel,
        `post-${index + 1}`,
        expect.objectContaining({ text: 'New copy' }),
      ]),
    );
    expect(ports.store.replacePublicationPlacements).toHaveBeenCalledWith(
      'w1',
      'plan-1',
      'publication-1',
      dto,
      expect.arrayContaining([
        expect.objectContaining({ managedPostId: 'post-1' }),
      ]),
    );
    expect(context.progress).toHaveBeenLastCalledWith({
      phase: 'SCHEDULING',
      completed: 2,
      failed: 0,
    });
  });

  it('names the channel that refused and keeps the stored plan', async () => {
    const { run, ports } = setup();
    ports.posts.updateManagedPost
      .mockRejectedValueOnce(new BadRequestException('No rights to edit'))
      .mockResolvedValue({});

    const result = await run();

    expect(result.status).toBe('PARTIAL');
    expect(result.failures).toEqual([
      expect.objectContaining({
        stepKey: 'publication-1:channel-1',
        retryable: true,
      }),
    ]);
    expect(ports.posts.updateManagedPost).toHaveBeenCalledTimes(2);
    expect(ports.store.replacePublicationPlacements).not.toHaveBeenCalled();
  });

  it('stops before the next edit when the job is cancelled', async () => {
    const { run, ports, context } = setup();
    context.checkpoint
      .mockResolvedValueOnce(undefined)
      .mockRejectedValue(new WorkspaceJobStop('cancel'));

    await expect(run()).rejects.toBeInstanceOf(WorkspaceJobStop);

    expect(ports.posts.updateManagedPost).toHaveBeenCalledTimes(1);
    expect(ports.store.replacePublicationPlacements).not.toHaveBeenCalled();
  });

  it('edits nothing when a managed post is gone', async () => {
    const { run, ports } = setup();
    ports.store.managedPostsForPublicationUpdate.mockResolvedValue([]);

    await expect(run()).resolves.toEqual({
      status: 'FAILED',
      errorCode: 'CROSS_PROMOTION_PUBLICATION_UPDATE_REFUSED',
    });

    expect(ports.posts.updateManagedPost).not.toHaveBeenCalled();
  });
});
