import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { WorkspaceJobRegistry } from '../../operations/workspace-jobs/workspace-job-registry.service';
import { WorkspaceJobsService } from '../../operations/workspace-jobs/workspace-jobs.service';
import { CrossPromotionScheduleAdmissionService } from './cross-promotion-schedule-admission.service';
import type { CreateCrossPromotionPlanDto } from './dto';

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

const FUTURE = '2100-01-02T10:00:00.000Z';
const EARLIER = '2100-01-01T08:00:00.000Z';
const ACTIVE = ['QUEUED', 'RUNNING'];

/** Class instance, as the validation pipe hands a body to the controller. */
class Body {
  kind = 'OWN_CHANNELS';
  title = 'Promotion';
  publisherChannelIds = ['channel-1', 'channel-2'];
  partnerChannelIds: string[] = [];
  targets: object[] = [];
  publicationPost: object = {
    title: 'Post',
    text: 'Text',
    publisherPlacements: [
      { telegramChannelId: 'channel-1', scheduledAt: FUTURE },
      { telegramChannelId: 'channel-2', scheduledAt: EARLIER },
    ],
  };
  scheduledAt = FUTURE;
}
const body = (change: Partial<Body> = {}) =>
  Object.assign(new Body(), change) as unknown as CreateCrossPromotionPlanDto;

/** Plans and jobs in memory, with the unique indexes of the job table. */
function setup() {
  const jobs: Row[] = [];
  const plans: Row[] = [];
  const matches = (row: Row, where: Where) =>
    Object.entries(where).every(([field, expected]) =>
      expected && typeof expected === 'object'
        ? (expected as { in: unknown[] }).in.includes(row[field])
        : row[field] === expected,
    );
  const prisma = {
    workspaceJob: {
      findUnique: jest.fn(
        ({ where }: { where: { workspaceId_idempotencyKey: Where } }) =>
          Promise.resolve(
            jobs.find((job) =>
              matches(job, where.workspaceId_idempotencyKey),
            ) ?? null,
          ),
      ),
      findFirst: jest.fn(({ where }: { where: Where }) =>
        Promise.resolve(jobs.find((job) => matches(job, where)) ?? null),
      ),
      create: jest.fn(({ data }: { data: Row }) => {
        const taken = jobs.some(
          (job) =>
            job.workspaceId === data.workspaceId &&
            (job.idempotencyKey === data.idempotencyKey ||
              (ACTIVE.includes(job.status as string) &&
                job.subjectId === data.subjectId)),
        );
        if (taken) {
          return Promise.reject(
            new Prisma.PrismaClientKnownRequestError('Unique', {
              code: 'P2002',
              clientVersion: 'test',
            }),
          );
        }
        const job: Row = {
          id: `job-${jobs.length + 1}`,
          status: 'QUEUED',
          progressCompleted: 0,
          failedCount: 0,
          failures: [],
          errorCode: null,
          attemptCount: 0,
          expiresAt: null,
          nextAttemptAt: null,
          cancelRequestedAt: null,
          acknowledgedAt: null,
          startedAt: null,
          finishedAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        jobs.push(job);
        return Promise.resolve(job);
      }),
    },
    crossPromotionPlan: {
      findFirst: jest.fn(({ where }: { where: Where }) =>
        Promise.resolve(plans.find((plan) => matches(plan, where)) ?? null),
      ),
    },
    telegramManagedPost: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const workspace = {
    resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('w1'),
  };
  const savePlan = (dto: CreateCrossPromotionPlanDto, id: string) => {
    const plan = {
      ...(JSON.parse(JSON.stringify(dto)) as Row),
      id,
      workspaceId: 'w1',
      status: 'DRAFT',
      advertiserId: null,
      partnerTelegramUsername: null,
      scheduledAt: new Date(dto.scheduledAt),
      trackingEndsAt: null,
      placementPostIds: [],
    };
    plans.push(plan);
    return plan;
  };
  const create = jest.fn(
    (_userId: string, dto: CreateCrossPromotionPlanDto, id: string) =>
      Promise.resolve(savePlan(dto, id)),
  );
  const registry = new WorkspaceJobRegistry();
  registry.register({
    kind: 'cross_promotion.schedule',
    authorize: () => Promise.resolve(true),
    run: () => Promise.resolve({ status: 'SUCCEEDED' }),
  });
  const runner = { wake: jest.fn() };
  const jobsService = new WorkspaceJobsService(
    prisma as never,
    workspace as never,
    registry,
    runner as never,
  );
  const service = new CrossPromotionScheduleAdmissionService(
    prisma as never,
    workspace as never,
    { create } as never,
    jobsService,
    {} as never,
    {} as never,
  );
  return { service, jobs, plans, create, savePlan, prisma, runner, workspace };
}

const KEY = 'key-00000001';

describe('CrossPromotionScheduleAdmissionService', () => {
  describe('a new plan', () => {
    it('saves the plan and starts a job with one step per post', async () => {
      const { service, jobs, plans, runner } = setup();

      const admission = await service.createAndSchedule('user-1', body(), KEY);

      expect(plans).toHaveLength(1);
      expect(admission).toMatchObject({
        replayed: false,
        job: {
          kind: 'cross_promotion.schedule',
          status: 'QUEUED',
          subject: {
            type: 'CROSS_PROMOTION_PLAN',
            id: plans[0].id,
            title: 'Promotion',
          },
          progress: { phase: 'VALIDATING', completed: 0, total: 2 },
        },
      });
      // The job must run before the earliest post is due.
      expect(jobs[0].deadlineAt).toEqual(new Date(EARLIER));
      expect(jobs[0].actorUserId).toBe('user-1');
      expect(runner.wake).toHaveBeenCalledTimes(1);
    });

    it('answers a repeated request with the same job and no second plan', async () => {
      const { service, jobs, plans, create } = setup();
      const first = await service.createAndSchedule('user-1', body(), KEY);

      const second = await service.createAndSchedule('user-1', body(), KEY);

      expect(second).toMatchObject({
        replayed: true,
        job: { id: first.job.id },
      });
      expect(create).toHaveBeenCalledTimes(1);
      expect([plans.length, jobs.length]).toEqual([1, 1]);
    });

    it('finds its own plan after a stop between saving the plan and the job', async () => {
      const { service, jobs, plans, create, prisma } = setup();
      prisma.workspaceJob.create.mockRejectedValueOnce(
        new Error('connection lost'),
      );
      await expect(
        service.createAndSchedule('user-1', body(), KEY),
      ).rejects.toThrow('connection lost');
      expect([plans.length, jobs.length]).toEqual([1, 0]);

      const admission = await service.createAndSchedule('user-1', body(), KEY);

      expect(create).toHaveBeenCalledTimes(1);
      expect(plans).toHaveLength(1);
      expect(admission.job.subject?.id).toBe(plans[0].id);
    });

    it('joins a concurrent copy of the request that saved the plan first', async () => {
      const { service, jobs, plans, create, savePlan } = setup();
      create.mockImplementationOnce((_userId, dto, id) => {
        savePlan(dto, id);
        return Promise.reject(
          new ConflictException('This promotion already exists.'),
        );
      });

      const admission = await service.createAndSchedule('user-1', body(), KEY);

      expect(admission.job.subject?.id).toBe(plans[0].id);
      expect([plans.length, jobs.length]).toEqual([1, 1]);
    });

    it('passes on the refusal of a plan that duplicates another one', async () => {
      const { service, jobs, create } = setup();
      create.mockRejectedValueOnce(
        new ConflictException('This promotion already exists.'),
      );

      await expect(
        service.createAndSchedule('user-1', body(), KEY),
      ).rejects.toThrow('This promotion already exists.');
      expect(jobs).toEqual([]);
    });

    it('gives another request its own plan and refuses a reused key', async () => {
      const { service, plans } = setup();
      await service.createAndSchedule('user-1', body(), KEY);

      await expect(
        service.createAndSchedule('user-1', body({ title: 'Other' }), KEY),
      ).rejects.toMatchObject({
        response: { code: 'WORKSPACE_JOB_IDEMPOTENCY_CONFLICT' },
      });
      expect(plans).toHaveLength(1);

      await service.createAndSchedule(
        'user-1',
        body({ title: 'Other' }),
        'key-00000002',
      );
      expect(new Set(plans.map((plan) => plan.id)).size).toBe(2);
    });

    it('saves nothing without a key or for a time that has passed', async () => {
      const { service, plans, jobs } = setup();

      await expect(
        service.createAndSchedule('user-1', body(), undefined),
      ).rejects.toMatchObject({
        response: { code: 'WORKSPACE_JOB_IDEMPOTENCY_KEY_REQUIRED' },
      });
      await expect(
        service.createAndSchedule(
          'user-1',
          body({
            publicationPost: {
              title: 'Post',
              publisherPlacements: [
                { telegramChannelId: 'channel-1', scheduledAt: FUTURE },
                {
                  telegramChannelId: 'channel-2',
                  scheduledAt: '2001-01-01T10:00:00.000Z',
                },
              ],
            },
          }),
          KEY,
        ),
      ).rejects.toMatchObject({
        response: { code: 'TELEGRAM_POST_SCHEDULE_IN_PAST' },
      });
      expect([plans.length, jobs.length]).toEqual([0, 0]);
    });
  });

  describe('a saved draft', () => {
    it('starts a job for the draft and repeats it by key', async () => {
      const { service, jobs, savePlan } = setup();
      savePlan(body(), 'plan-1');

      const first = await service.resume('user-1', 'plan-1', KEY);
      const second = await service.resume('user-1', 'plan-1', KEY);

      expect(first.job).toMatchObject({
        subject: {
          type: 'CROSS_PROMOTION_PLAN',
          id: 'plan-1',
          title: 'Promotion',
        },
        progress: { total: 2 },
      });
      expect(second).toMatchObject({
        replayed: true,
        job: { id: first.job.id },
      });
      expect(jobs).toHaveLength(1);
      expect(jobs[0].deadlineAt).toEqual(new Date(EARLIER));
    });

    it('refuses a plan that already has an unfinished job', async () => {
      const { service, jobs, savePlan } = setup();
      savePlan(body(), 'plan-1');
      const { job } = await service.resume('user-1', 'plan-1', KEY);

      await expect(
        service.resume('user-2', 'plan-1', 'key-00000002'),
      ).rejects.toMatchObject({
        response: {
          code: 'WORKSPACE_JOB_SUBJECT_BUSY',
          details: { jobId: job.id },
        },
      });

      jobs[0].status = 'PARTIAL';
      await expect(
        service.resume('user-2', 'plan-1', 'key-00000002'),
      ).resolves.toMatchObject({ replayed: false });
    });

    it('refuses a plan that is missing, foreign or no longer a draft', async () => {
      const { service, jobs, savePlan, workspace } = setup();
      const plan = savePlan(body(), 'plan-1');

      await expect(
        service.resume('user-1', 'plan-9', KEY),
      ).rejects.toMatchObject({
        response: { code: 'CROSS_PROMOTION_PLAN_NOT_FOUND' },
      });
      workspace.resolveWorkspaceIdForUser.mockResolvedValueOnce('w2');
      await expect(
        service.resume('stranger', 'plan-1', KEY),
      ).rejects.toMatchObject({
        response: { code: 'CROSS_PROMOTION_PLAN_NOT_FOUND' },
      });
      plan.status = 'SCHEDULED';
      await expect(
        service.resume('user-1', 'plan-1', KEY),
      ).rejects.toMatchObject({
        response: { code: 'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE' },
      });
      expect(jobs).toEqual([]);
    });

    it('passes on a read error instead of calling the plan missing', async () => {
      const { service, prisma } = setup();
      prisma.crossPromotionPlan.findFirst.mockRejectedValueOnce(
        new Error('database is down'),
      );

      await expect(service.resume('user-1', 'plan-1', KEY)).rejects.toThrow(
        'database is down',
      );
    });
  });
});
