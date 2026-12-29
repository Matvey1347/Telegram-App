import { ConflictException, NotFoundException } from '@nestjs/common';
import { CrossPromotionRemovalAdmissionService } from './cross-promotion-removal-admission.service';

function setup() {
  const started = { job: { id: 'job-1' }, replayed: false };
  const prisma = { workspaceJob: { findFirst: jest.fn() } };
  prisma.workspaceJob.findFirst.mockResolvedValue(null);
  const plans = {
    removalContext: jest.fn().mockResolvedValue({
      workspaceId: 'w1',
      title: 'Promotion',
      placementCount: 8,
    }),
  };
  const jobs = {
    admit: jest.fn().mockResolvedValue(started),
    get: jest.fn((_user: string, id: string) => Promise.resolve({ id })),
  };
  const service = new CrossPromotionRemovalAdmissionService(
    prisma as never,
    { resolveWorkspaceIdForUser: () => Promise.resolve('w1') } as never,
    plans as never,
    jobs as never,
  );
  return { service, prisma, plans, jobs, started };
}

describe('CrossPromotionRemovalAdmissionService', () => {
  it('answers with a job at once and touches no post', async () => {
    const { service, jobs, started } = setup();

    await expect(service.remove('u1', 'plan-1')).resolves.toEqual({
      id: 'plan-1',
      ...started,
    });

    expect(jobs.admit).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: 'w1',
        actorUserId: 'u1',
        kind: 'cross_promotion.remove',
        subject: {
          type: 'CROSS_PROMOTION_PLAN',
          id: 'plan-1',
          title: 'Promotion',
        },
        total: 8,
        phase: 'DELETING',
        // Publications are served first: a removal never takes their place.
        deadlineAt: null,
      }),
    );
  });

  it('answers a repeat during the removal with the job at work', async () => {
    const { service, prisma, jobs } = setup();
    jobs.admit.mockRejectedValue(new ConflictException('busy'));
    prisma.workspaceJob.findFirst.mockResolvedValue({ id: 'job-1' });

    await expect(service.remove('u2', 'plan-1')).resolves.toEqual({
      id: 'plan-1',
      job: { id: 'job-1' },
      replayed: true,
    });
    expect(prisma.workspaceJob.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workspaceId: 'w1',
          kind: 'cross_promotion.remove',
          subjectType: 'CROSS_PROMOTION_PLAN',
          subjectId: 'plan-1',
          status: { in: ['QUEUED', 'RUNNING', 'SUCCEEDED'] },
        },
      }),
    );
  });

  it('answers a repeat after the removal with its outcome, not with an error', async () => {
    const { service, prisma, plans, jobs } = setup();
    plans.removalContext.mockRejectedValue(new NotFoundException());
    prisma.workspaceJob.findFirst.mockResolvedValue({ id: 'job-1' });

    await expect(service.remove('u1', 'plan-1')).resolves.toMatchObject({
      job: { id: 'job-1' },
      replayed: true,
    });
    expect(jobs.admit).not.toHaveBeenCalled();
  });

  it('refuses a plan that never was, and one another job is working on', async () => {
    const { service, plans, jobs } = setup();
    const busy = new ConflictException('busy');
    jobs.admit.mockRejectedValue(busy);
    await expect(service.remove('u1', 'plan-1')).rejects.toBe(busy);

    const missing = new NotFoundException();
    plans.removalContext.mockRejectedValue(missing);
    await expect(service.remove('u1', 'plan-2')).rejects.toBe(missing);
  });
});
