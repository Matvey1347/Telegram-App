import { Logger } from '@nestjs/common';
import { loadActiveJobSummaries } from './workspace-job-subject-summaries';

type JobRow = {
  id: string;
  workspaceId: string;
  kind: string;
  status: string;
  phase: string;
  progressCompleted: number;
  progressTotal: number;
  failedCount: number;
  subjectType: string | null;
  subjectId: string | null;
};

type JobQuery = {
  where: {
    workspaceId: string;
    subjectType: string;
    subjectId: { in: string[] };
    status: { in: string[] };
  };
};

function job(patch: Partial<JobRow>): JobRow {
  return {
    id: `job-${patch.subjectId ?? 'none'}-${patch.status ?? 'RUNNING'}`,
    workspaceId: 'workspace-1',
    kind: 'cross_promotion.schedule',
    status: 'RUNNING',
    phase: 'EXECUTING',
    progressCompleted: 0,
    progressTotal: 1,
    failedCount: 0,
    subjectType: 'CROSS_PROMOTION_PLAN',
    subjectId: null,
    ...patch,
  };
}

/** A job table that answers by the conditions of the query, as the database does. */
function jobTable(rows: JobRow[]) {
  const findMany = jest.fn(({ where }: JobQuery) =>
    Promise.resolve(
      rows.filter(
        (row) =>
          row.workspaceId === where.workspaceId &&
          row.subjectType === where.subjectType &&
          row.subjectId !== null &&
          where.subjectId.in.includes(row.subjectId) &&
          where.status.in.includes(row.status),
      ),
    ),
  );
  return { workspaceJob: { findMany } };
}

describe('loadActiveJobSummaries', () => {
  afterEach(() => jest.restoreAllMocks());

  it('returns the running and the queued job of the asked subjects in one query', async () => {
    const prisma = jobTable([
      job({
        subjectId: 'plan-a',
        progressCompleted: 3,
        progressTotal: 7,
        failedCount: 1,
      }),
      job({ subjectId: 'plan-b', status: 'QUEUED', phase: 'VALIDATING' }),
      job({ subjectId: 'plan-other' }),
    ]);

    const found = await loadActiveJobSummaries(
      prisma as never,
      'workspace-1',
      'CROSS_PROMOTION_PLAN',
      ['plan-a', 'plan-b', 'plan-idle'],
    );

    expect([...found.keys()].sort()).toEqual(['plan-a', 'plan-b']);
    expect(found.get('plan-a')).toEqual({
      id: 'job-plan-a-RUNNING',
      kind: 'cross_promotion.schedule',
      status: 'RUNNING',
      progress: { phase: 'EXECUTING', completed: 3, total: 7, failed: 1 },
    });
    expect(found.get('plan-b')?.status).toBe('QUEUED');
    expect(prisma.workspaceJob.findMany).toHaveBeenCalledTimes(1);
  });

  it.each(['SUCCEEDED', 'PARTIAL', 'FAILED', 'CANCELLED'])(
    'leaves out a %s job: the card stops showing progress',
    async (status) => {
      const prisma = jobTable([job({ subjectId: 'plan-a', status })]);

      const found = await loadActiveJobSummaries(
        prisma as never,
        'workspace-1',
        'CROSS_PROMOTION_PLAN',
        ['plan-a'],
      );

      expect(found.size).toBe(0);
    },
  );

  it('never shows a job of another workspace or of another kind of subject', async () => {
    const prisma = jobTable([
      job({ subjectId: 'shared-id', workspaceId: 'workspace-2' }),
      job({ subjectId: 'shared-id', subjectType: 'TELEGRAM_AD_SALE' }),
    ]);

    const found = await loadActiveJobSummaries(
      prisma as never,
      'workspace-1',
      'CROSS_PROMOTION_PLAN',
      ['shared-id'],
    );

    expect(found.size).toBe(0);
  });

  it('asks the database nothing when there are no subjects', async () => {
    const prisma = jobTable([job({ subjectId: 'plan-a' })]);

    const found = await loadActiveJobSummaries(
      prisma as never,
      'workspace-1',
      'CROSS_PROMOTION_PLAN',
      [],
    );

    expect(found.size).toBe(0);
    expect(prisma.workspaceJob.findMany).not.toHaveBeenCalled();
  });

  it('shows the subjects without a job when the job table cannot be read', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const prisma = {
      workspaceJob: {
        findMany: jest
          .fn()
          .mockRejectedValue(
            Object.assign(new Error('gone'), { code: 'P2021' }),
          ),
      },
    };

    const found = await loadActiveJobSummaries(
      prisma as never,
      'workspace-1',
      'CROSS_PROMOTION_PLAN',
      ['plan-a'],
    );

    expect(found.size).toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      'WORKSPACE_JOB_SUMMARY_READ_FAILED CROSS_PROMOTION_PLAN P2021',
    );
  });
});
