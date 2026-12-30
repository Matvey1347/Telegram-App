import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ResponseCacheService } from '../../../common/response-cache.service';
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
      updateMany: jest.fn(({ where, data }: { where: Where; data: Row }) => {
        const plan = plans.find((row) => matches(row, where));
        if (plan) Object.assign(plan, data);
        return Promise.resolve({ count: plan ? 1 : 0 });
      }),
      findFirst: jest.fn(({ where }: { where: Where }) =>
        Promise.resolve(plans.find((plan) => matches(plan, where)) ?? null),
      ),
    },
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
    new ResponseCacheService(),
  );
  /** What the stream route reads of a saved draft, or its refusal. */
  const resumeSchedulingContext = jest.fn((_userId: string, id: string) => {
    const plan = plans.find((row) => row.id === id);
    return plan
      ? Promise.resolve({ dto: plan })
      : Promise.reject(new NotFoundException('Cross-promotion plan not found'));
  });
  const service = new CrossPromotionScheduleAdmissionService(
    prisma as never,
    workspace as never,
    { create, resumeSchedulingContext } as never,
    jobsService,
  );
  return {
    service,
    jobs,
    plans,
    create,
    savePlan,
    prisma,
    runner,
    workspace,
    registry,
    resumeSchedulingContext,
    jobsService,
  };
}

const KEY = 'key-00000001';

describe('CrossPromotionScheduleAdmissionService', () => {
  describe('a new plan', () => {
    afterEach(() => jest.useRealTimers());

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

    it('still starts the job of its own saved plan after one of its times has passed', async () => {
      const { service, jobs, plans, create, prisma } = setup();
      prisma.workspaceJob.create.mockRejectedValueOnce(
        new Error('connection lost'),
      );
      await expect(
        service.createAndSchedule('user-1', body(), KEY),
      ).rejects.toThrow('connection lost');
      // The earlier of the two posts has become due meanwhile.
      jest
        .useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] })
        .setSystemTime(new Date(Date.parse(EARLIER) + 60_000));

      const admission = await service.createAndSchedule('user-1', body(), KEY);

      expect(create).toHaveBeenCalledTimes(1);
      expect(admission.job).toMatchObject({
        subject: { id: plans[0].id },
        progress: { total: 2 },
      });
      // A deadline behind us would outrun other jobs and forbid a retry.
      expect(jobs[0].deadlineAt).toEqual(new Date(FUTURE));

      // With every time behind, the job has no deadline at all.
      jobs.length = 0;
      jest.setSystemTime(new Date(Date.parse(FUTURE) + 60_000));
      await service.createAndSchedule('user-1', body(), KEY);
      expect(jobs[0].deadlineAt).toBeNull();
    });

    it('refuses a repeat whose plan has been scheduled since its job was forgotten', async () => {
      const { service, jobs, plans, create } = setup();
      await service.createAndSchedule('user-1', body(), KEY);
      // The job is past its retention period; the plan lives on.
      jobs.length = 0;
      plans[0].status = 'SCHEDULED';

      await expect(
        service.createAndSchedule('user-1', body(), KEY),
      ).rejects.toMatchObject({
        response: { code: 'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE' },
      });
      expect(create).toHaveBeenCalledTimes(1);
      expect(jobs).toEqual([]);
    });

    it('gives the same form its own plan under another key and in another workspace', async () => {
      const { service, create, workspace } = setup();
      await service.createAndSchedule('user-1', body(), KEY);
      await service.createAndSchedule('user-1', body(), 'key-00000002');
      workspace.resolveWorkspaceIdForUser.mockResolvedValueOnce('w2');
      await service.createAndSchedule('user-1', body(), KEY);

      const ids = create.mock.calls.map(([, , id]) => id);
      expect(ids).toHaveLength(3);
      expect(new Set(ids).size).toBe(3);
    });

    it('does not schedule the old form when a changed one arrives under the key of a lost job', async () => {
      const { service, plans, prisma } = setup();
      prisma.workspaceJob.create.mockRejectedValueOnce(
        new Error('connection lost'),
      );
      await expect(
        service.createAndSchedule('user-1', body(), KEY),
      ).rejects.toThrow('connection lost');

      const admission = await service.createAndSchedule(
        'user-1',
        body({ title: 'Changed' }),
        KEY,
      );

      expect(plans.map((plan) => plan.title)).toEqual(['Promotion', 'Changed']);
      expect(admission.job.subject).toMatchObject({
        id: plans[1].id,
        title: 'Changed',
      });
    });

    it('never hands the plan of one member to another who sends the same key and form', async () => {
      const { service, plans, prisma } = setup();
      prisma.workspaceJob.create.mockRejectedValueOnce(
        new Error('connection lost'),
      );
      await expect(
        service.createAndSchedule('user-1', body(), KEY),
      ).rejects.toThrow('connection lost');

      const admission = await service.createAndSchedule('user-2', body(), KEY);

      expect(plans).toHaveLength(2);
      expect(admission.job.subject?.id).toBe(plans[1].id);
      expect(plans[1].id).not.toBe(plans[0].id);
    });
  });

  describe('a saved draft', () => {
    afterEach(() => jest.useRealTimers());

    it('starts a job for the draft and repeats it by key', async () => {
      const { service, jobs, savePlan } = setup();
      savePlan(body(), 'plan-1');

      const first = await service.resume('user-1', 'plan-1', KEY);
      const second = await service.resume('user-1', 'plan-1', KEY);

      expect(first).toMatchObject({
        replayed: false,
        job: {
          subject: {
            type: 'CROSS_PROMOTION_PLAN',
            id: 'plan-1',
            title: 'Promotion',
          },
          progress: { phase: 'VALIDATING', total: 2 },
        },
      });
      expect(second).toMatchObject({
        replayed: true,
        job: { id: first.job.id },
      });
      expect(jobs).toHaveLength(1);
      expect(jobs[0].deadlineAt).toEqual(new Date(EARLIER));
    });

    // A deadline in the past would put the job before every other one and
    // forbid its automatic retries.
    it('gives a resumed draft a fresh owner in the same admission', async () => {
      const { service, jobs, savePlan } = setup();
      const plan = savePlan(body(), 'plan-1');
      Object.assign(plan, { claimToken: 'old-owner' });
      await service.resume('user-1', 'plan-1', KEY);
      const payload = jobs[0].payload as { resumeClaimToken: string };
      expect(payload.resumeClaimToken).toEqual(expect.any(String));
      expect(payload.resumeClaimToken).not.toBe('old-owner');
      expect(plan).toMatchObject({ claimToken: payload.resumeClaimToken });
    });

    it('returns the concurrent same-key job if the plan left DRAFT before admission', async () => {
      const { service, jobsService, savePlan } = setup();
      savePlan(body(), 'plan-1');
      const replay = { job: { id: 'existing' }, replayed: true };
      jest
        .spyOn(jobsService, 'findReplay')
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(replay as never);
      jest
        .spyOn(jobsService, 'admit')
        .mockRejectedValueOnce(new BadRequestException('plan changed'));
      await expect(service.resume('user-1', 'plan-1', KEY)).resolves.toBe(
        replay,
      );
    });

    it('takes its deadline from the posts still ahead', async () => {
      const { service, jobs, savePlan } = setup();
      savePlan(body(), 'plan-1');
      jest
        .useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] })
        .setSystemTime(new Date(Date.parse(EARLIER) + 60_000));

      await service.resume('user-1', 'plan-1', KEY);

      expect(jobs[0].deadlineAt).toEqual(new Date(FUTURE));
    });

    it('refuses a plan that already has an unfinished job and names the job', async () => {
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
      expect(jobs).toHaveLength(1);
    });

    it('passes on the refusal of the plan and starts no job', async () => {
      const { service, jobs, savePlan, resumeSchedulingContext } = setup();
      savePlan(body(), 'plan-1');

      await expect(service.resume('user-1', 'plan-9', KEY)).rejects.toThrow(
        NotFoundException,
      );
      resumeSchedulingContext.mockRejectedValueOnce(
        new BadRequestException('Only an incomplete promotion can resume'),
      );
      await expect(service.resume('user-1', 'plan-1', KEY)).rejects.toThrow(
        'Only an incomplete promotion can resume',
      );
      expect(jobs).toEqual([]);
    });

    it('refuses a draft with no post to schedule', async () => {
      const { service, jobs, savePlan } = setup();
      savePlan(
        body({ publicationPost: { title: 'Post', publisherPlacements: [] } }),
        'plan-1',
      );

      await expect(
        service.resume('user-1', 'plan-1', KEY),
      ).rejects.toMatchObject({
        response: { code: 'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE' },
      });
      expect(jobs).toEqual([]);
    });

    // A request outside a job may be at work on a saved plan: the section
    // refuses the job in its own transaction, for a draft and for the repeat
    // of a request whose earlier copy saved the plan.
    it('starts no job for a saved plan that the section refuses', async () => {
      const { service, jobs, savePlan, registry, prisma } = setup();
      savePlan(body(), 'plan-1');
      const held = new ConflictException('CROSS_PROMOTION_PLAN_HELD');
      const exclusive = jest.fn().mockRejectedValue(held);
      registry.get('cross_promotion.schedule')!.exclusive = exclusive;

      await expect(service.resume('user-1', 'plan-1', KEY)).rejects.toBe(held);
      expect(exclusive).toHaveBeenCalledWith(
        { workspaceId: 'w1', subjectId: 'plan-1' },
        expect.any(Function),
      );

      prisma.workspaceJob.create.mockRejectedValueOnce(new Error('lost'));
      exclusive.mockImplementationOnce(
        (_item: unknown, write: (db: unknown) => unknown) => write(prisma),
      );
      await expect(
        service.createAndSchedule('user-1', body(), 'key-00000003'),
      ).rejects.toThrow('lost');
      await expect(
        service.createAndSchedule('user-1', body(), 'key-00000003'),
      ).rejects.toBe(held);
      expect(jobs).toEqual([]);
    });
  });
});
