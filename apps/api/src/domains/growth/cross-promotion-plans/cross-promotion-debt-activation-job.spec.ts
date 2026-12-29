import {
  CrossPromotionScheduleJob,
  type CrossPromotionScheduleJobPorts,
} from './cross-promotion-schedule-job';

const emptyPost = {
  title: '',
  text: '',
  publisherPublications: [],
  publisherPlacements: [],
};

function setup(status = 'DRAFT', post: object = emptyPost, total = 0) {
  const store = {
    schedulingState: jest
      .fn()
      .mockResolvedValue({
        status,
        dto: {
          kind: 'DIRECT_MUTUAL',
          title: 'VP',
          publisherChannelIds: ['own'],
          targets: [],
          scheduledAt: '2100-01-01T10:00:00Z',
          publicationPost: post,
        },
        saved: [],
        placements: [],
        statusById: new Map(),
      }),
    activateDebtOnly: jest.fn().mockResolvedValue(true),
    holdsDraft: jest.fn(),
    saveDraftPlacements: jest.fn(),
    channelSummaries: jest.fn(),
  };
  const posts = {
    createManagedPost: jest.fn(),
    scheduleManagedPost: jest.fn(),
    publishManagedPostNow: jest.fn(),
    deleteManagedPost: jest.fn(),
  };
  const notifyScheduled = jest.fn();
  const checkpoint = jest.fn().mockResolvedValue(undefined);
  const moduleRef = {
    registerRequestByContextId: jest.fn(),
    resolve: jest.fn().mockRejectedValue(new Error('Telegram unavailable')),
  };
  const job = new CrossPromotionScheduleJob(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    moduleRef as never,
  );
  const context = {
    job: {
      id: 'job',
      workspaceId: 'w',
      actorUserId: 'u',
      subjectType: 'CROSS_PROMOTION_PLAN',
      subjectId: 'plan',
      payload: null,
      progressTotal: total,
      deadlineAt: null,
      attemptCount: 1,
    },
    checkpoint,
    progress: jest.fn(),
  } as never;
  const run = (mode: 'SCHEDULE' | 'PUBLISH_NOW' = 'SCHEDULE') =>
    job.run(context, {
      store,
      posts,
      notifyScheduled,
      validate: jest.fn(),
      groups: {} as never,
      mode,
    } as unknown as CrossPromotionScheduleJobPorts);
  const runFor = () =>
    job.runFor(context, 'SCHEDULE', { store: store as never });
  return { run, runFor, store, posts, notifyScheduled, checkpoint, moduleRef };
}

it('activates a zero-step job without creating, scheduling or notifying about a post', async () => {
  const { run, store, posts, notifyScheduled, checkpoint } = setup();
  await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });
  expect(checkpoint).toHaveBeenCalled();
  expect(store.activateDebtOnly).toHaveBeenCalledWith('w', 'plan');
  expect(posts.createManagedPost).not.toHaveBeenCalled();
  expect(posts.scheduleManagedPost).not.toHaveBeenCalled();
  expect(notifyScheduled).not.toHaveBeenCalled();
});

it('does not resolve Telegram services for a zero-step job', async () => {
  const { runFor, moduleRef } = setup();
  await expect(runFor()).resolves.toEqual({ status: 'SUCCEEDED' });
  expect(moduleRef.resolve).not.toHaveBeenCalled();
});

it('does not reschedule a post added after the zero-step job activated', async () => {
  const ready = {
    ...emptyPost,
    publisherPublications: [
      {
        id: 'debt',
        post: { title: 'Own', text: 'Own' },
        placements: [
          { telegramChannelId: 'own', scheduledAt: '2100-01-02T10:00:00Z' },
        ],
      },
    ],
  };
  const { run, store, posts } = setup('ACTIVE', ready);
  await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });
  expect(store.activateDebtOnly).toHaveBeenCalled();
  expect(posts.createManagedPost).not.toHaveBeenCalled();
});

it('refuses immediate publishing or a plan that no longer qualifies', async () => {
  const immediate = setup();
  await expect(immediate.run('PUBLISH_NOW')).resolves.toMatchObject({
    status: 'FAILED',
  });
  expect(immediate.store.activateDebtOnly).not.toHaveBeenCalled();
  const refused = setup();
  refused.store.activateDebtOnly.mockResolvedValue(false);
  await expect(refused.run()).resolves.toMatchObject({ status: 'FAILED' });
});
