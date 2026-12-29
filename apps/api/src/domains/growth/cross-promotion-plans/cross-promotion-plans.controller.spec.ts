import {
  type ExecutionContext,
  Global,
  type INestApplication,
  Module,
  RequestMethod,
  Scope,
  UnauthorizedException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Response } from 'express';
import request from 'supertest';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { StreamResponseService } from '../../../common/stream/stream-response.service';
import { ResponseCacheService } from '../../../common/response-cache.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceJobRetentionService } from '../../operations/workspace-jobs/workspace-job-retention.service';
import { WorkspaceJobRunner } from '../../operations/workspace-jobs/workspace-job-runner.service';
import { WorkspaceJobsModule } from '../../operations/workspace-jobs/workspace-jobs.module';
import { CrossPromotionPlanBotNotificationService } from './cross-promotion-plan-bot-notification.service';
import { CrossPromotionPlanDraftService } from './cross-promotion-plan-draft.service';
import { CrossPromotionPlanSchedulingService } from './cross-promotion-plan-scheduling.service';
import { planHoldTable } from './__fixtures__/plan-hold-table';
import { CrossPromotionPlanHold } from './cross-promotion-plan-hold.interceptor';
import { CrossPromotionPlanHoldService } from './cross-promotion-plan-hold.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { CrossPromotionPlansController } from './cross-promotion-plans.controller';
import { CrossPromotionPermissionGuard } from './cross-promotion-permission.guard';
import { CrossPromotionPlansService } from './cross-promotion-plans.service';
import { CrossPromotionPublicationTimeMoveService } from './cross-promotion-publication-time-move.service';
import { CrossPromotionRemovalAdmissionService } from './cross-promotion-removal-admission.service';
import { CrossPromotionScheduleAdmissionService } from './cross-promotion-schedule-admission.service';

/** Every route of the controller that changes something, held or not. */
function changingRoutes() {
  const prototype =
    CrossPromotionPlansController.prototype as unknown as Record<
      string,
      object
    >;
  const routes = Object.getOwnPropertyNames(prototype)
    .filter((name) => name !== 'constructor')
    .map((name) => {
      const handler = prototype[name];
      const method = Reflect.getMetadata('method', handler) as RequestMethod;
      const interceptors = (Reflect.getMetadata('__interceptors__', handler) ??
        []) as unknown[];
      return {
        route: `${RequestMethod[method]} ${Reflect.getMetadata('path', handler) as string}`,
        changes: method !== RequestMethod.GET,
        guarded: interceptors.includes(CrossPromotionPlanHold),
      };
    })
    .filter(({ changes }) => changes);
  const pick = (guarded: boolean) =>
    routes
      .filter((route) => route.guarded === guarded)
      .map(({ route }) => route)
      .sort();
  return { guarded: pick(true), open: pick(false) };
}

describe('CrossPromotionPlansController', () => {
  it('refuses every change of a plan or its posts while a job holds the plan, and marks the plan while one runs', () => {
    expect(changingRoutes().guarded).toEqual([
      'PATCH :id',
      'PATCH :id/details',
      'PATCH :id/draft',
      'PATCH :id/publications/:publicationId/channels/:channelId/schedule',
      'PATCH :id/publications/:publicationId/times',
      'POST :id/added-placements',
      'POST :id/merge',
      'POST :id/publications/:publicationId/channels/:channelId/replace-schedule',
      'POST :id/publications/:publicationId/publish-now-stream',
    ]);
  });

  // A new changing route must be put in one of the two lists on purpose.
  it('leaves open only admission and routes that touch neither placements nor posts', () => {
    expect(changingRoutes().open).toEqual([
      // Admission of a job: refused by the job layer while the plan is held.
      'DELETE :id',
      // Its title, link counters and bot message do not meet a job's writes.
      // Retired: answers 410 and touches nothing.
      'PATCH :id/publications/:publicationId/telegram',
      'PATCH :id/title',
      // Admission of a job: refused by the job layer while the plan is held.
      'POST :id/publication-update-jobs',
      'POST :id/publications/:publicationId/publish-now-jobs',
      'POST :id/publish-now-jobs',
      // Retired: answers 410 and touches nothing.
      'POST :id/publish-now-stream',
      'POST :id/refresh-invite-links',
      // Admission of a job: refused by the job layer while the plan is held.
      'POST :id/reschedule-jobs',
      'POST :id/resume-jobs',
      // Retired: answers 410 and touches nothing.
      'POST :id/resume-stream',
      'POST :id/schedule-stream',
      'POST :id/send-to-bot',
      // No plan yet.
      'POST drafts',
      'POST schedule-jobs',
      'POST schedule-stream',
    ]);
  });
});

/**
 * The controller with the real job module behind its guard; the plan services
 * and the database are stand-ins.
 */
describe('CrossPromotionPlansController while a job holds a plan', () => {
  let app: INestApplication;
  /** Plan id → id of its unfinished job, in workspace `w1`. */
  const busy = new Map<string, string>();
  let signedIn = true;
  const findJob = jest.fn(
    ({ where }: { where: { workspaceId: string; subjectId: string } }) => {
      const id = where.workspaceId === 'w1' && busy.get(where.subjectId);
      return Promise.resolve(id ? { id } : null);
    },
  );
  const holds = planHoldTable(
    (planId) => (planId.startsWith('plan-') ? 'w1' : undefined),
    { workspaceJob: { findFirst: findJob } },
  );
  /** The marks on the plan at the moment its route is working. */
  let heldMeanwhile: string[] = [];
  const scheduling = {
    addPlacements: jest.fn(() => {
      heldMeanwhile = holds.rows.map(({ planId }) => planId);
      return Promise.resolve({ saved: true });
    }),
  };
  const removal = { remove: jest.fn().mockResolvedValue({ id: 'plan-1' }) };
  const settled = () => new Promise((resolve) => setImmediate(resolve));
  const plans = {
    mergeHistorical: jest.fn(() => {
      heldMeanwhile = holds.rows.map(({ planId }) => planId);
      return Promise.resolve({ merged: true });
    }),
  };
  const admission = {
    createAndSchedule: jest.fn().mockResolvedValue({ admitted: 'new' }),
    resume: jest.fn().mockResolvedValue({ admitted: 'saved' }),
  };
  const stream = {
    stream: jest.fn((res: Response) => res.status(200).json({ stream: true })),
  };
  const http = () =>
    request(app.getHttpServer() as Parameters<typeof request>[0]);
  const refusal = (jobId: string) => ({
    code: 'WORKSPACE_JOB_SUBJECT_BUSY',
    message: 'Another job is already running for this item',
    details: { jobId },
  });

  @Global()
  @Module({
    providers: [
      {
        provide: WorkspaceService,
        scope: Scope.REQUEST,
        useFactory: () => ({
          resolveWorkspaceIdForUser: () => Promise.resolve('w1'),
        }),
      },
      ResponseCacheService,
    ],
    exports: [WorkspaceService, ResponseCacheService],
  })
  class WorkspaceStandInModule {}

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [WorkspaceStandInModule, WorkspaceJobsModule],
      controllers: [CrossPromotionPlansController],
      providers: [
        { provide: CrossPromotionPlansService, useValue: plans },
        { provide: CrossPromotionPlanSchedulingService, useValue: scheduling },
        { provide: StreamResponseService, useValue: stream },
        { provide: CrossPromotionPlanBotNotificationService, useValue: {} },
        { provide: CrossPromotionPlanDraftService, useValue: {} },
        { provide: CrossPromotionPublicationTimeMoveService, useValue: {} },
        CrossPromotionPlanHoldService,
        {
          provide: WorkspaceAuthorizationService,
          useValue: { require: jest.fn().mockResolvedValue(undefined) },
        },
        {
          provide: CrossPromotionScheduleAdmissionService,
          useValue: admission,
        },
        { provide: CrossPromotionRemovalAdmissionService, useValue: removal },
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(holds.prisma)
      .overrideProvider(WorkspaceJobRunner)
      .useValue({ wake: jest.fn() })
      .overrideProvider(WorkspaceJobRetentionService)
      .useValue({})
      .overrideGuard(CrossPromotionPermissionGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          if (!signedIn) throw new UnauthorizedException();
          context.switchToHttp().getRequest<{ user: object }>().user = {
            sub: 'user-1',
          };
          return true;
        },
      })
      .compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterAll(() => app.close());
  beforeEach(() => {
    busy.clear();
    holds.rows.length = 0;
    holds.events.length = 0;
    heldMeanwhile = [];
    signedIn = true;
    jest.clearAllMocks();
  });

  // 10049: the answer must not wait for Telegram, nor block the job it starts.
  it('accepts a deletion as a job, leaving no mark on the plan', async () => {
    busy.set('plan-1', 'job-7');
    await http()
      .delete('/cross-promotion-plans/plan-1')
      .expect(202, { id: 'plan-1' });
    expect(removal.remove).toHaveBeenCalledWith('user-1', 'plan-1');
    expect(holds.events).toEqual([]);
  });

  it('saves a started plan through the one route that also schedules a new future post', async () => {
    await http()
      .patch('/cross-promotion-plans/plan-1')
      .send({ title: 'x' })
      .expect(200, { saved: true });
    expect(scheduling.addPlacements).toHaveBeenCalledWith(
      'user-1',
      'plan-1',
      expect.anything(),
      expect.any(Function),
    );
  });

  it('marks the plan while its route works and frees it when the route ends, also in failure', async () => {
    await http().patch('/cross-promotion-plans/plan-1').expect(200);
    await settled();
    expect(heldMeanwhile).toEqual(['plan-1']);
    expect(holds.rows).toEqual([]);

    scheduling.addPlacements.mockRejectedValueOnce(
      new Error('Telegram is down'),
    );
    await http().patch('/cross-promotion-plans/plan-1').expect(500);
    await settled();
    expect(holds.rows).toEqual([]);
  });

  it('refuses to change a plan that a job holds and names the job', async () => {
    busy.set('plan-1', 'job-7');

    await http()
      .patch('/cross-promotion-plans/plan-1')
      .expect(409, refusal('job-7'));
    expect(scheduling.addPlacements).not.toHaveBeenCalled();
    expect(holds.rows).toEqual([]);
  });

  it('answers a stream route with the refusal before any stream begins', async () => {
    busy.set('plan-1', 'job-7');

    await http()
      .post('/cross-promotion-plans/plan-1/publications/p1/publish-now-stream')
      .expect('Content-Type', /json/)
      .expect(409, refusal('job-7'));
    expect(stream.stream).not.toHaveBeenCalled();

    await http()
      .post('/cross-promotion-plans/plan-2/publications/p1/publish-now-stream')
      .expect(200, { stream: true });
  });

  it('answers the retired create, resume and reschedule streams with 410 and a refresh message, starting nothing', async () => {
    for (const [path, replacement] of [
      ['/cross-promotion-plans/schedule-stream', 'schedule-jobs'],
      ['/cross-promotion-plans/plan-1/resume-stream', ':id/resume-jobs'],
      ['/cross-promotion-plans/plan-1/schedule-stream', ':id/reschedule-jobs'],
      ['/cross-promotion-plans/plan-1/publish-now-stream', ':id/publish-now-jobs'],
    ]) {
      await http()
        .post(path)
        .expect(410)
        .expect((res) => {
          expect(res.body).toMatchObject({
            code: 'CROSS_PROMOTION_STREAM_RETIRED',
            replacement,
          });
          expect(res.body.message).toMatch(/refresh/i);
        });
    }
    expect(stream.stream).not.toHaveBeenCalled();
    expect(holds.rows).toEqual([]);
  });

  it('refuses a merge that would delete a plan held by a job', async () => {
    busy.set('plan-2', 'job-9');

    await http()
      .post('/cross-promotion-plans/plan-1/merge')
      .send({ sourcePlanId: 'plan-2' })
      .expect(409, refusal('job-9'));
    expect(plans.mergeHistorical).not.toHaveBeenCalled();

    await http()
      .post('/cross-promotion-plans/plan-1/merge')
      .send({ sourcePlanId: 'plan-3' })
      .expect(201, { merged: true });
    // Both plans are marked: the merge deletes the source.
    expect(heldMeanwhile).toEqual(['plan-1', 'plan-3']);
    await settled();
    expect(holds.rows).toEqual([]);
  });

  it('accepts a job with the key of the request and answers 202', async () => {
    await http()
      .post('/cross-promotion-plans/schedule-jobs')
      .set('Idempotency-Key', 'key-00000001')
      .send({ title: 'Promotion' })
      .expect(202, { admitted: 'new' });
    expect(admission.createAndSchedule).toHaveBeenCalledWith(
      'user-1',
      { title: 'Promotion' },
      'key-00000001',
    );
  });

  it('accepts a job for a saved draft without marking the plan itself', async () => {
    await http()
      .post('/cross-promotion-plans/plan-1/resume-jobs')
      .set('Idempotency-Key', 'key-00000002')
      .expect(202, { admitted: 'saved' });
    expect(admission.resume).toHaveBeenCalledWith(
      'user-1',
      'plan-1',
      'key-00000002',
    );
    // A mark of its own would refuse the very job it admits.
    expect(holds.events).toEqual([]);
  });

  it('asks who the caller is before it looks for a job', async () => {
    signedIn = false;
    busy.set('plan-1', 'job-7');

    await http().delete('/cross-promotion-plans/plan-1').expect(401);
    expect(findJob).not.toHaveBeenCalled();
  });
});
