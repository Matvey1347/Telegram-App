import type { WorkspaceJob as WorkspaceJobRow } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceJobStop } from './workspace-job-registry.service';
import {
  WORKSPACE_JOB_LEASE_MS,
  WorkspaceJobRunSession,
} from './workspace-job-run-session';

type Stored = Record<string, unknown>;

/** One stored job; a write lands only while the lease token still matches. */
function setup(changes: Stored = {}) {
  const stored: Stored = {
    id: 'job-1',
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
  const updateManyAndReturn = jest.fn(
    ({ where, data }: { where: Stored; data: Stored }) => {
      const owned = Object.entries(where).every(
        ([field, expected]) => stored[field] === expected,
      );
      if (owned) Object.assign(stored, data);
      return Promise.resolve(owned ? [{ ...stored }] : []);
    },
  );
  let stopping = false;
  const session = new WorkspaceJobRunSession(
    { workspaceJob: { updateManyAndReturn } } as unknown as PrismaService,
    { ...stored } as unknown as WorkspaceJobRow,
    () => stopping,
  );
  return {
    stored,
    session,
    writes: updateManyAndReturn,
    stopProcess: () => (stopping = true),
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

describe('WorkspaceJobRunSession', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-12T10:00:00Z') });
  });
  afterEach(() => jest.useRealTimers());

  it('makes no further remote call once another executor owns the job', async () => {
    const { session, stored } = setup();
    const remote = jest.fn((step: number) => {
      if (step !== 2) return;
      // The process stalls past its lease and the job is claimed elsewhere.
      jest.advanceTimersByTime(WORKSPACE_JOB_LEASE_MS + 1_000);
      Object.assign(stored, { leaseToken: 'token-b', progressCompleted: 7 });
    });

    await expect(work(session, remote)).rejects.toBeInstanceOf(
      WorkspaceJobStop,
    );

    expect(remote).toHaveBeenCalledTimes(2);
    expect(session.stop).toBe('lease');
    // The new owner's progress is untouched by the late writer.
    expect(stored).toMatchObject({
      leaseToken: 'token-b',
      progressCompleted: 7,
    });
    session.close();
  });

  it('never moves progress back and never past the total', async () => {
    const { session, stored } = setup({ progressCompleted: 4 });
    const { progress } = session.context();

    await progress({ phase: 'CREATING_POSTS', completed: 2 });
    expect(stored.progressCompleted).toBe(4);

    await progress({ phase: 'CREATING_POSTS', completed: 6, failed: 2 });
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

  it('stops before the next step once cancel was requested', async () => {
    const { session, stored } = setup();
    const remote = jest.fn((step: number) => {
      if (step === 1) stored.cancelRequestedAt = new Date();
    });

    await expect(work(session, remote)).rejects.toBeInstanceOf(
      WorkspaceJobStop,
    );

    expect(remote).toHaveBeenCalledTimes(1);
    expect(session.stop).toBe('cancel');
    expect(stored.progressCompleted).toBe(1);
    session.close();
  });

  it('stops at the next checkpoint when the process shuts down', async () => {
    const { session, stopProcess, writes } = setup();
    const remote = jest.fn((step: number) => {
      if (step === 3) stopProcess();
    });

    await expect(work(session, remote)).rejects.toBeInstanceOf(
      WorkspaceJobStop,
    );

    expect(remote).toHaveBeenCalledTimes(3);
    expect(session.stop).toBe('shutdown');
    expect(session.completed).toBe(3);
    // Only the first step was written; the runner saves the rest on release.
    expect(writes).toHaveBeenCalledTimes(1);
    session.close();
  });

  it('keeps the lease through a long step and leaves no timer behind', async () => {
    const { session, stored, writes } = setup();
    const firstLease = (stored.leaseUntil as Date).getTime();
    session.keepAlive();

    await jest.advanceTimersByTimeAsync(40_000);
    expect(writes).toHaveBeenCalledTimes(1);
    expect((stored.leaseUntil as Date).getTime()).toBe(firstLease + 40_000);
    await jest.advanceTimersByTimeAsync(40_000);
    expect(writes).toHaveBeenCalledTimes(2);

    session.close();
    expect(jest.getTimerCount()).toBe(0);
    await jest.advanceTimersByTimeAsync(120_000);
    expect(writes).toHaveBeenCalledTimes(2);
  });

  it('refuses a job that was not claimed', () => {
    expect(() => setup({ leaseToken: null })).toThrow(/claimed/);
  });
});
