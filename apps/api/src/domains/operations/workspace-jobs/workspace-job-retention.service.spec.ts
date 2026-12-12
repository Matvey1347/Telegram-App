import type { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceJobRegistry } from './workspace-job-registry.service';
import { WorkspaceJobRetentionService } from './workspace-job-retention.service';

type Row = Record<string, unknown> & { id: string };
type Where = Record<string, unknown>;

const DAY = 86_400_000;
const now = new Date('2026-12-12T00:00:00Z');
const daysAgo = (days: number) => new Date(now.getTime() - days * DAY);

function matches(row: Row, where: Where) {
  return Object.entries(where).every(([field, filter]) => {
    const actual = row[field];
    const {
      in: among,
      notIn,
      lt,
    } = filter as {
      in?: unknown[];
      notIn?: unknown[];
      lt?: Date;
    };
    if (among) return among.includes(actual);
    if (notIn) return !notIn.includes(actual);
    return actual instanceof Date && lt !== undefined && actual < lt;
  });
}

function setup(rows: Row[]) {
  const workspaceJob = {
    findMany: jest.fn(({ where, take }: { where: Where; take: number }) =>
      Promise.resolve(rows.filter((row) => matches(row, where)).slice(0, take)),
    ),
    deleteMany: jest.fn(({ where }: { where: Where }) => {
      const gone = rows.filter((row) => matches(row, where));
      gone.forEach((row) => rows.splice(rows.indexOf(row), 1));
      return Promise.resolve({ count: gone.length });
    }),
    updateMany: jest.fn(({ where, data }: { where: Where; data: Row }) => {
      const hit = rows.filter((row) => matches(row, where));
      hit.forEach((row) => Object.assign(row, data));
      return Promise.resolve({ count: hit.length });
    }),
  };
  const registry = new WorkspaceJobRegistry();
  registry.register({
    kind: 'cross_promotion.schedule',
    authorize: () => Promise.resolve(true),
    run: () => Promise.resolve({ status: 'SUCCEEDED' }),
  });
  const service = new WorkspaceJobRetentionService(
    { workspaceJob } as unknown as PrismaService,
    registry,
  );
  return { service, workspaceJob };
}

const job = (id: string, changes: Partial<Row>): Row => ({
  id,
  kind: 'cross_promotion.schedule',
  status: 'SUCCEEDED',
  createdAt: daysAgo(20),
  expiresAt: null,
  ...changes,
});

describe('WorkspaceJobRetentionService', () => {
  it('deletes finished jobs past their expiry and nothing else', async () => {
    const rows = [
      job('expired', { status: 'FAILED', expiresAt: daysAgo(1) }),
      job('fresh', { status: 'PARTIAL', expiresAt: daysAgo(-3) }),
      // Retried: back in the queue, its old expiry was cleared.
      job('retried', { status: 'QUEUED', expiresAt: null }),
      // Never deleted while unfinished, whatever its expiry says.
      job('running', { status: 'RUNNING', expiresAt: daysAgo(1) }),
    ];
    const { service } = setup(rows);

    await expect(service.cleanup(now)).resolves.toEqual({
      deleted: 1,
      orphaned: 0,
    });
    expect(rows.map((row) => row.id)).toEqual(['fresh', 'retried', 'running']);
  });

  it('deletes in batches of five hundred', async () => {
    const rows = Array.from({ length: 1_200 }, (_, index) =>
      job(`job-${index}`, { expiresAt: daysAgo(1) }),
    );
    const { service, workspaceJob } = setup(rows);

    await expect(service.cleanup(now)).resolves.toMatchObject({
      deleted: 1_200,
    });
    expect(workspaceJob.deleteMany).toHaveBeenCalledTimes(3);
    expect(rows).toHaveLength(0);
  });

  it('ends a job no version has understood for the whole retention period', async () => {
    const rows = [
      job('orphan', { kind: 'retired.kind', status: 'QUEUED' }),
      job('young', {
        kind: 'retired.kind',
        status: 'QUEUED',
        createdAt: daysAgo(13),
      }),
      job('known', { status: 'RUNNING' }),
    ];
    const { service } = setup(rows);

    await expect(service.cleanup(now)).resolves.toEqual({
      deleted: 0,
      orphaned: 1,
    });
    // It frees its subject now and is deleted with the others later.
    expect(rows[0]).toMatchObject({
      status: 'FAILED',
      errorCode: 'WORKSPACE_JOB_KIND_UNSUPPORTED',
      finishedAt: now,
      expiresAt: daysAgo(-14),
      leaseToken: null,
    });
    expect(rows[1].status).toBe('QUEUED');
    expect(rows[2].status).toBe('RUNNING');
  });
});
