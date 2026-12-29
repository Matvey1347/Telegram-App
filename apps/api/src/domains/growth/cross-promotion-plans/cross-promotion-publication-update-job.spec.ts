import { BadRequestException } from '@nestjs/common';
import { WorkspaceJobStop } from '../../operations/workspace-jobs/workspace-job-registry.service';
import { CrossPromotionPublicationUpdateJob } from './cross-promotion-publication-update-job';
import type { CreateCrossPromotionPlanDto } from './dto';
import { stableJson } from '../../operations/workspace-jobs/workspace-job-fingerprint';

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
    superseded: jest.fn().mockResolvedValue(false),
    storedPublications: jest
      .fn()
      .mockResolvedValue(dto.publicationPost.publisherPublications),
  };
  const context = {
    job: {
      id: 'job-1',
      workspaceId: 'w1',
      actorUserId: 'u1',
      subjectId: 'plan-1',
      payload: {
        publicationIds: ['publication-1'],
        dto,
        base: <Record<string, string>>{
          'publication-1': stableJson(
            dto.publicationPost.publisherPublications![0],
          ),
        },
      },
    },
    checkpoint: jest.fn().mockResolvedValue(undefined),
    progress: jest.fn().mockResolvedValue(undefined),
  };
  const authorization = {
    can: jest.fn().mockResolvedValue(false),
  };
  const prisma = {
    crossPromotionPlan: {
      findFirst: jest.fn().mockResolvedValue({ createdByUserId: 'u1' }),
    },
  };
  const moduleRef = {
    registerRequestByContextId: jest.fn(),
    resolve: jest.fn().mockResolvedValue(authorization),
  };
  const job = new CrossPromotionPublicationUpdateJob(
    prisma as never,
    {} as never,
    moduleRef as never,
    {} as never,
  );
  const run = () => job.run(context as never, ports);
  return { run, job, authorization, ports, posts: ports.posts, context };
}

describe('CrossPromotionPublicationUpdateJob', () => {
  it('edits the partner post in every channel, then saves the plan', async () => {
    const { run, ports, posts, context } = setup();

    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });

    expect(posts.updateManagedPost.mock.calls).toEqual(
      CHANNELS.map((channel, index) => [
        'u1',
        channel,
        `post-${index + 1}`,
        expect.objectContaining({
          text: 'New copy',
          // Never a new message instead of the edited one.
          inPlaceOnly: true,
        }) as unknown,
      ]),
    );
    expect(ports.store.replacePublicationPlacements).toHaveBeenCalledWith(
      'w1',
      'plan-1',
      'publication-1',
      dto,
      [
        expect.objectContaining({ managedPostId: 'post-1' }),
        expect.objectContaining({ managedPostId: 'post-2' }),
      ],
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

  it('saves each partner post as soon as all its channels have it', async () => {
    const { run, ports, context } = setup();
    const second = {
      ...dto.publicationPost.publisherPublications![0],
      id: 'publication-2',
      placements: [{ telegramChannelId: 'channel-1', scheduledAt: AT }],
    };
    ports.storedPublications.mockResolvedValue([
      dto.publicationPost.publisherPublications![0],
      second,
    ]);
    context.job.payload = {
      base: {
        'publication-1': stableJson(
          dto.publicationPost.publisherPublications![0],
        ),
        'publication-2': stableJson(second),
      },
      publicationIds: ['publication-1', 'publication-2'],
      dto: {
        ...dto,
        publicationPost: {
          ...dto.publicationPost,
          publisherPublications: [
            ...dto.publicationPost.publisherPublications!,
            second,
          ],
        },
      },
    };
    ports.store.placementsForReschedule.mockResolvedValue(
      ['publication-1', 'publication-2'].map((publicationId) => ({
        telegramChannelId: 'channel-1',
        managedPostId: `${publicationId}-post`,
        publicationId,
      })),
    );
    ports.store.publicationScheduleForUpdate.mockImplementation(
      (_workspace: string, _plan: string, id: string) =>
        Promise.resolve(
          (id === 'publication-1' ? CHANNELS : ['channel-1']).map(
            (telegramChannelId) => ({ telegramChannelId, scheduledAt: AT }),
          ),
        ),
    );
    ports.store.managedPostsForPublicationUpdate.mockImplementation(
      (_workspace: string, _plan: string, id: string) =>
        Promise.resolve([{ id: `${id}-post`, telegramChannelId: 'channel-1' }]),
    );
    ports.posts.updateManagedPost
      .mockResolvedValueOnce({})
      .mockRejectedValue(new BadRequestException('No rights to edit'));

    const result = await run();

    expect(result.status).toBe('PARTIAL');
    expect(result.failures).toEqual([
      expect.objectContaining({ stepKey: 'publication-2:channel-1' }),
    ]);
    expect(
      ports.store.replacePublicationPlacements.mock.calls.map(
        (call: unknown[]) => call[2],
      ),
    ).toEqual(['publication-1']);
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

  it('keeps the automatic deletion of each placement', async () => {
    const { run, posts, context } = setup();
    const placements =
      context.job.payload.dto.publicationPost.publisherPublications![0]
        .placements;
    context.job.payload = {
      ...context.job.payload,
      dto: {
        ...dto,
        publicationPost: {
          ...dto.publicationPost,
          publisherPublications: [
            {
              ...dto.publicationPost.publisherPublications![0],
              placements: placements.map((placement) => ({
                ...placement,
                deleteAt: '2100-01-03T10:00:00.000Z',
              })),
            },
          ],
        },
      },
    };

    await run();

    expect(posts.updateManagedPost).toHaveBeenCalledWith(
      'u1',
      'channel-1',
      'post-1',
      expect.objectContaining({ deleteAfterHours: 24 }),
    );
  });

  it.each([
    [
      'a newer job took the plan',
      (ports: ReturnType<typeof setup>['ports']) =>
        ports.superseded.mockResolvedValue(true),
    ],
    [
      'the stored partner post changed since',
      (ports: ReturnType<typeof setup>['ports']) =>
        ports.storedPublications.mockResolvedValue([
          {
            ...dto.publicationPost.publisherPublications![0],
            post: { title: 'Partner', text: 'Newer copy' },
          },
        ]),
    ],
  ])('never brings old content back when %s', async (_name, change) => {
    const { run, ports, posts } = setup();
    change(ports);

    await expect(run()).resolves.toEqual({
      status: 'FAILED',
      errorCode: 'CROSS_PROMOTION_PUBLICATION_UPDATE_SUPERSEDED',
    });

    expect(posts.updateManagedPost).not.toHaveBeenCalled();
  });

  it('records the edits already made when cancelled during the last one', async () => {
    const { run, ports, context } = setup();
    context.checkpoint
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValue(new WorkspaceJobStop('cancel'));

    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });

    expect(ports.posts.updateManagedPost).toHaveBeenCalledTimes(2);
    // Telegram already has the new copy: the plan must say so.
    expect(ports.store.replacePublicationPlacements).toHaveBeenCalledTimes(1);
  });

  it('lets only a member who may publish this promotion manage its job', async () => {
    const { job, authorization } = setup();
    const target = {
      id: 'j1',
      workspaceId: 'w1',
      actorUserId: 'u1',
      subjectType: 'CROSS_PROMOTION_PLAN',
      subjectId: 'plan-1',
    };
    const allow = (...permissions: string[]) =>
      authorization.can.mockImplementation((_user: string, asked: string) =>
        Promise.resolve(permissions.includes(asked)),
      );

    await expect(job.authorize('u2', target, 'view')).resolves.toBe(true);
    allow('advertising.editAny');
    await expect(job.authorize('u2', target, 'manage')).resolves.toBe(false);
    allow('posts.publish', 'advertising.editAny');
    await expect(job.authorize('u2', target, 'manage')).resolves.toBe(true);
    // Own promotions only: this one was made by another member.
    allow('posts.publish', 'advertising.editOwn');
    await expect(job.authorize('u2', target, 'manage')).resolves.toBe(false);
    await expect(job.authorize('u1', target, 'manage')).resolves.toBe(true);
  });

  it('edits and saves a reimported post that lost its local id', async () => {
    const { run, ports, posts } = setup();
    ports.store.managedPostsForPublicationUpdate.mockResolvedValue(
      CHANNELS.map((telegramChannelId, index) => ({
        id: `imported-${index + 1}`,
        linkedManagedPostId: `post-${index + 1}`,
        telegramChannelId,
      })),
    );

    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });

    expect(posts.updateManagedPost.mock.calls[0]?.[2]).toBe('imported-1');
    expect(ports.store.replacePublicationPlacements.mock.calls[0]?.[4]).toEqual(
      [
        expect.objectContaining({ managedPostId: 'imported-1' }),
        expect.objectContaining({ managedPostId: 'imported-2' }),
      ],
    );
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
