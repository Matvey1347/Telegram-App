import { NotFoundException } from '@nestjs/common';
import {
  WorkspaceJobRunSession,
  WORKSPACE_JOB_LEASE_MS,
} from '../../operations/workspace-jobs/workspace-job-run-session';
import { planUnavailable } from './cross-promotion-plan-lock';
import { CrossPromotionScheduleJob } from './cross-promotion-schedule-job';

const emptyPost = {
  title: '',
  text: '',
  publisherPublications: [],
  publisherPlacements: [],
};

function setup(status = 'DRAFT', post: object = emptyPost, total = 0) {
  const store = {
    schedulingState: jest.fn().mockResolvedValue({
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
    });
  const runFor = () => job.runFor(context, 'SCHEDULE', { store });
  return {
    job,
    run,
    runFor,
    store,
    posts,
    notifyScheduled,
    checkpoint,
    moduleRef,
  };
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

it('retries a temporary database failure instead of finalizing the job as failed', async () => {
  const { run, store } = setup();
  const error = planUnavailable('plan', new Error('database unavailable'));
  store.activateDebtOnly.mockRejectedValue(error);
  await expect(run()).rejects.toBe(error);
});

it('retries while another operation temporarily holds the plan in rescheduling', async () => {
  const { run, posts } = setup('RESCHEDULING');
  await expect(run()).rejects.toThrow();
  expect(posts.createManagedPost).not.toHaveBeenCalled();
});

it('retries if an addition claims the plan between reading and activating it', async () => {
  const { run, store, posts } = setup();
  store.activateDebtOnly.mockImplementationOnce(() => {
    store.schedulingState.mockResolvedValueOnce({ status: 'RESCHEDULING' });
    return Promise.resolve(false);
  });
  await expect(run()).rejects.toThrow();
  expect(posts.createManagedPost).not.toHaveBeenCalled();
});

it('leaves no uncertain step in a real job session when activation needs a retry', async () => {
  const { job, store } = setup();
  const session = new WorkspaceJobRunSession(
    {} as never,
    {
      id: 'job',
      workspaceId: 'w',
      actorUserId: 'u',
      subjectId: 'plan',
      leaseToken: 'lease',
      leaseUntil: new Date(Date.now() + WORKSPACE_JOB_LEASE_MS),
      progressTotal: 0,
      progressCompleted: 0,
      failedCount: 0,
      phase: 'SCHEDULING',
    } as never,
    () => false,
  );
  try {
    await session.checkpoint();
    store.activateDebtOnly.mockRejectedValue(
      planUnavailable('plan', new Error('database unavailable')),
    );
    await expect(
      job.runFor(session.context(), 'SCHEDULE', { store }),
    ).rejects.toThrow();
    expect(session.stepInFlight).toBe(false);
  } finally {
    session.close();
  }
});

it.each(['SCHEDULED', 'ACTIVE'])(
  'retries if a concurrent claim ends in %s before the second read',
  async (status) => {
    const { run, store, posts } = setup();
    store.activateDebtOnly.mockImplementationOnce(() => {
      store.schedulingState.mockResolvedValueOnce({ status });
      return Promise.resolve(false);
    });
    await expect(run()).rejects.toThrow();
    expect(posts.createManagedPost).not.toHaveBeenCalled();
  },
);

it('reports a plan deleted between reads as not found', async () => {
  const { run, store } = setup();
  store.activateDebtOnly.mockImplementationOnce(() => {
    store.schedulingState.mockRejectedValueOnce(new NotFoundException());
    return Promise.resolve(false);
  });
  await expect(run()).resolves.toEqual({
    status: 'FAILED',
    errorCode: 'CROSS_PROMOTION_PLAN_NOT_FOUND',
  });
});

it('reports a missing channel during activation as invalid rather than a missing plan', async () => {
  const { run, store } = setup();
  store.activateDebtOnly.mockRejectedValue(
    new NotFoundException('channel missing'),
  );
  await expect(run()).resolves.toEqual({
    status: 'FAILED',
    errorCode: 'CROSS_PROMOTION_PLAN_INVALID',
  });
});

it('does not retry or occupy an ordinary started plan after a refused zero-step job', async () => {
  const { run, store, posts } = setup('ACTIVE');
  store.schedulingState.mockResolvedValueOnce({
    status: 'ACTIVE',
    deferredOwnOnly: false,
  });
  store.activateDebtOnly.mockResolvedValue(false);
  await expect(run()).resolves.toEqual({
    status: 'FAILED',
    errorCode: 'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
  });
  expect(posts.createManagedPost).not.toHaveBeenCalled();
});
