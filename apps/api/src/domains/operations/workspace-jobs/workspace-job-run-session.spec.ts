import type { WorkspaceJob as WorkspaceJobRow } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceJobStop } from './workspace-job-registry.service';
import {
  WORKSPACE_JOB_LEASE_MS,
  WorkspaceJobRunSession,
} from './workspace-job-run-session';

type Stored = Record<string, unknown>;

/** One stored job; a write lands only while its `where` still matches. */
function setup(changes: Stored = {}) {
  const stored: Stored = {
    id: 'job-1',
    workspaceId: 'w1',
    actorUserId: 'author',
    idempotencyKey: 'key-00000001',
    status: 'RUNNING',
    leaseToken: 'token-a',
    leaseUntil: new Date(Date.now() + WORKSPACE_JOB_LEASE_MS),
    phase: 'CREATING_POSTS',
    progressCompleted: 0,
    progressTotal: 10,
    failedCount: 0,
    cancelRequestedAt: null,
    ...changes,
  };
  const database = { down: false, gate: Promise.resolve() };
  const apply = async ({ where, data }: { where: Stored; data: Stored }) => {
    await database.gate;
    if (database.down) throw new Error('database is unreachable');
    const owned = Object.entries(where).every(
      ([field, expected]) => stored[field] === expected,
    );
    if (owned) Object.assign(stored, data);
    return owned;
  };
  const updateManyAndReturn = jest.fn(async (args: never) =>
    (await apply(args)) ? [{ ...stored }] : [],
  );
  const updateMany = jest.fn(async (args: never) => ({
    count: (await apply(args)) ? 1 : 0,
  }));
  let stopping = false;
  const session = new WorkspaceJobRunSession(
    {
      workspaceJob: { updateManyAndReturn, updateMany },
    } as unknown as PrismaService,
    { ...stored } as unknown as WorkspaceJobRow,
    () => stopping,
  );
  return {
    stored,
    session,
    database,
    writes: updateManyAndReturn,
    stopProcess: () => (stopping = true),
    leaseUntil: () => (stored.leaseUntil as Date).getTime(),
  };
}

/** A handler loop: checkpoint, remote call, progress. */
async function work(session: WorkspaceJobRunSession, remote: jest.Mock) {
  const { checkpoint, progress } = session.context();
  for (let step = 1; step <= 10; step += 1) {
    await checkpoint();
    await remote(step);
    await progress({ phase: 'CREATING_POSTS', completed: step });
  }
}

const stoppedBy = (reason: string) =>
  expect.objectContaining({ reason }) as unknown;

describe('WorkspaceJobRunSession', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-12T10:00:00Z') });
  });
  afterEach(() => jest.useRealTimers());

  it('makes no further remote call once another executor owns the job', async () => {
    const { session, stored } = setup();
    const remote = jest.fn((step: number) => {
      if (step !== 2) return;
      // The process stalls past its lease and the job is claimed elsewhere;
      // the next write of this session finds that out.
      jest.advanceTimersByTime(WORKSPACE_JOB_LEASE_MS + 1_000);
      Object.assign(stored, { leaseToken: 'token-b', progressCompleted: 7 });
    });

    await expect(work(session, remote)).rejects.toEqual(stoppedBy('lease'));

    expect(remote).toHaveBeenCalledTimes(2);
    // The new owner's progress is untouched, and the job is not released.
    expect(await session.release({ status: 'SUCCEEDED' })).toBe(false);
    expect(stored).toMatchObject({
      status: 'RUNNING',
      leaseToken: 'token-b',
      progressCompleted: 7,
    });
  });

  it('never moves progress back, past the total or to a broken number', async () => {
    const { session, stored } = setup({ progressCompleted: 4 });
    const { progress } = session.context();

    await progress({ phase: 'CREATING_POSTS', completed: 2 });
    await progress({ phase: 'CREATING_POSTS', completed: Number.NaN });
    expect(stored.progressCompleted).toBe(4);

    await progress({ phase: 'CREATING_POSTS', completed: 6.9, failed: 2 });
    expect(stored.progressCompleted).toBe(6);
    jest.advanceTimersByTime(1_000);
    await progress({ phase: 'SCHEDULING', completed: 99, failed: 1 });

    expect(stored).toMatchObject({
      phase: 'SCHEDULING',
      progressCompleted: 10,
      failedCount: 2,
    });
    session.close();
  });

  it('writes at most once a second and nothing for an unchanged state', async () => {
    const { session, stored, writes } = setup();
    const { progress, checkpoint } = session.context();

    await checkpoint();
    await progress({ phase: 'CREATING_POSTS', completed: 0 });
    expect(writes).not.toHaveBeenCalled();

    await progress({ phase: 'CREATING_POSTS', completed: 1 });
    await progress({ phase: 'CREATING_POSTS', completed: 2 });
    await progress({ phase: 'CREATING_POSTS', completed: 3 });
    await checkpoint();
    expect(writes).toHaveBeenCalledTimes(1);
    expect(stored.progressCompleted).toBe(1);

    // The held-back values go out with the next checkpoint.
    jest.advanceTimersByTime(1_000);
    await checkpoint();
    expect(writes).toHaveBeenCalledTimes(2);
    expect(stored.progressCompleted).toBe(3);
    session.close();
  });

  it('keeps what a job says about its done steps, with the progress', async () => {
    const { session, stored, writes, database } = setup();
    const { keep, progress, checkpoint } = session.context();

    keep({ done: 1 });
    await progress({ phase: 'CREATING_POSTS', completed: 1 });
    expect(stored).toMatchObject({ payload: { done: 1 }, progressCompleted: 1 });

    // A failed write is not forgotten.
    jest.advanceTimersByTime(1_000);
    database.down = true;
    keep({ done: 2 });
    await progress({ phase: 'CREATING_POSTS', completed: 2 });
    expect(stored).toMatchObject({ payload: { done: 1 } });
    database.down = false;
    jest.advanceTimersByTime(1_000);
    await checkpoint();
    expect(stored).toMatchObject({ payload: { done: 2 } });

    // The payload goes out once, not with every renewal of the lease.
    jest.advanceTimersByTime(1_000);
    await progress({ phase: 'CREATING_POSTS', completed: 3 });
    expect(writes.mock.lastCall?.[0]).not.toHaveProperty('data.payload');

    keep({ done: 3 });
    await session.release({ status: 'PARTIAL' });
    expect(stored).toMatchObject({ payload: { done: 3 }, status: 'PARTIAL' });
  });

  it('lets a finished job drop what it kept', async () => {
    const { session, stored } = setup();
    session.context().keep({ done: 1 });
    await session.release({ status: 'SUCCEEDED', payload: 'dropped' });
    expect(stored.payload).toBe('dropped');
  });

  it('stops before the next step once cancel was requested', async () => {
    const { session, stored } = setup();
    const remote = jest.fn((step: number) => {
      if (step === 1) stored.cancelRequestedAt = new Date();
    });

    await expect(work(session, remote)).rejects.toEqual(stoppedBy('cancel'));

    expect(remote).toHaveBeenCalledTimes(1);
    expect(stored.progressCompleted).toBe(1);
    session.close();
  });

  it('notices a cancel from another process while no progress is written', async () => {
    const { session, stored, writes } = setup();
    const { checkpoint } = session.context();
    stored.cancelRequestedAt = new Date();

    // Steps that are already done are skipped: checkpoints only.
    await checkpoint();
    jest.advanceTimersByTime(3_000);
    await checkpoint();
    expect(writes).not.toHaveBeenCalled();

    jest.advanceTimersByTime(2_000);
    await expect(checkpoint()).rejects.toEqual(stoppedBy('cancel'));
    expect(writes).toHaveBeenCalledTimes(1);
    session.close();
  });

  it('keeps the lease of a long step, from the claim on and after a cancel', async () => {
    const { session, leaseUntil, writes } = setup();
    const claimedUntil = leaseUntil();

    // The first step outlasts the lease without a single progress write.
    await jest.advanceTimersByTimeAsync(40_000);
    expect(leaseUntil()).toBe(claimedUntil + 40_000);

    // Cancel forbids the next step; the running one still owns the job.
    session.requestCancel();
    await jest.advanceTimersByTimeAsync(80_000);
    expect(writes).toHaveBeenCalledTimes(3);
    expect(leaseUntil()).toBe(claimedUntil + 120_000);
    await expect(session.context().checkpoint()).rejects.toEqual(
      stoppedBy('cancel'),
    );
    session.close();
  });

  it('returns the job to the queue with its progress on shutdown', async () => {
    const { session, stored, stopProcess, writes } = setup();
    const remote = jest.fn((step: number) => {
      if (step === 3) stopProcess();
    });

    await expect(work(session, remote)).rejects.toEqual(stoppedBy('shutdown'));

    expect(remote).toHaveBeenCalledTimes(3);
    // Only the first step was written; the rest goes with the release.
    expect(writes).toHaveBeenCalledTimes(1);
    expect(await session.release({ status: 'QUEUED' })).toBe(true);
    expect(stored).toMatchObject({
      status: 'QUEUED',
      progressCompleted: 3,
      leaseToken: null,
      leaseUntil: null,
    });
    expect(jest.getTimerCount()).toBe(0);
  });

  it('does not fail a finished step when its progress cannot be stored', async () => {
    const { session, stored, database } = setup();
    const { progress, checkpoint } = session.context();
    await progress({ phase: 'CREATING_POSTS', completed: 1 });

    database.down = true;
    jest.advanceTimersByTime(1_000);
    await expect(
      progress({ phase: 'CREATING_POSTS', completed: 2 }),
    ).resolves.toBeUndefined();
    await expect(checkpoint()).resolves.toBeUndefined();
    expect(stored.progressCompleted).toBe(1);

    // The pending value is written as soon as the database answers again.
    database.down = false;
    jest.advanceTimersByTime(1_000);
    await checkpoint();
    expect(stored.progressCompleted).toBe(2);
    session.close();
  });

  it('makes no remote call on a lease it could not confirm', async () => {
    const { session, database } = setup();
    const remote = jest.fn();
    database.down = true;

    await jest.advanceTimersByTimeAsync(WORKSPACE_JOB_LEASE_MS - 10_000);

    await expect(work(session, remote)).rejects.toEqual(stoppedBy('infra'));
    expect(remote).not.toHaveBeenCalled();
    session.close();
  });

  it('never lets an older snapshot land after a newer one', async () => {
    const { session, stored, database, writes } = setup();
    let open = () => undefined as void;
    database.gate = new Promise<void>((resolve) => (open = resolve));

    // A lease renewal is still in flight when a step reports progress.
    await jest.advanceTimersByTimeAsync(41_000);
    const reported = session
      .context()
      .progress({ phase: 'CREATING_POSTS', completed: 5 });
    await jest.advanceTimersByTimeAsync(0);
    expect(writes).toHaveBeenCalledTimes(1);

    open();
    await reported;
    expect(writes).toHaveBeenCalledTimes(2);
    expect(stored.progressCompleted).toBe(5);
    session.close();
  });

  it('knows whether a step may be in flight', async () => {
    const { session } = setup();
    const { checkpoint, progress } = session.context();
    expect(session.stepInFlight).toBe(false);

    await checkpoint();
    expect(session.stepInFlight).toBe(true);
    await progress({ phase: 'CREATING_POSTS', completed: 1 });
    expect(session.stepInFlight).toBe(false);

    // A refused checkpoint opens no step.
    session.requestCancel();
    await expect(checkpoint()).rejects.toBeInstanceOf(WorkspaceJobStop);
    expect(session.stepInFlight).toBe(false);
    session.close();
  });

  it('is inert after close: no step, no write, no timer', async () => {
    const { session, writes } = setup();
    const { checkpoint, progress } = session.context();
    session.close();

    await expect(checkpoint()).rejects.toBeInstanceOf(WorkspaceJobStop);
    await progress({ phase: 'CREATING_POSTS', completed: 4 });
    await jest.advanceTimersByTimeAsync(WORKSPACE_JOB_LEASE_MS);

    expect(writes).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('gives a handler the job without lease or idempotency internals', () => {
    const { session } = setup();
    expect(session.context().job).toEqual({
      id: 'job-1',
      workspaceId: 'w1',
      actorUserId: 'author',
      subjectType: undefined,
      subjectId: undefined,
      payload: undefined,
      progressTotal: 10,
      deadlineAt: undefined,
      attemptCount: undefined,
    });
    session.close();
    expect(() => setup({ leaseToken: null })).toThrow(/claimed/);
  });
});
