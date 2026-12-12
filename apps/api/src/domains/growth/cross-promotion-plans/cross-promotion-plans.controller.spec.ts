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
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceJobRetentionService } from '../../operations/workspace-jobs/workspace-job-retention.service';
import { WorkspaceJobRunner } from '../../operations/workspace-jobs/workspace-job-runner.service';
import { WorkspaceJobsModule } from '../../operations/workspace-jobs/workspace-jobs.module';
import { CrossPromotionPlanBotNotificationService } from './cross-promotion-plan-bot-notification.service';
import { CrossPromotionPlanDraftService } from './cross-promotion-plan-draft.service';
import { CrossPromotionPlanSchedulingService } from './cross-promotion-plan-scheduling.service';
import {
  CrossPromotionPlanIdle,
  CrossPromotionPlansController,
} from './cross-promotion-plans.controller';
import { CrossPromotionPlansService } from './cross-promotion-plans.service';
import { CrossPromotionPublicationTimeMoveService } from './cross-promotion-publication-time-move.service';
import { CrossPromotionScheduleAdmissionService } from './cross-promotion-schedule-admission.service';

/** Every route of the controller that changes something, by guard. */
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
      const guards = (Reflect.getMetadata('__guards__', handler) ??
        []) as unknown[];
      return {
        route: `${RequestMethod[method]} ${Reflect.getMetadata('path', handler) as string}`,
        changes: method !== RequestMethod.GET,
        guarded: guards.includes(CrossPromotionPlanIdle),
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
  it('refuses every change of a plan or its posts while a job holds the plan', () => {
    expect(changingRoutes().guarded).toEqual([
      'DELETE :id',
      'PATCH :id',
      'PATCH :id/details',
      'PATCH :id/draft',
      'PATCH :id/publications/:publicationId/channels/:channelId/schedule',
      'PATCH :id/publications/:publicationId/telegram',
      'PATCH :id/publications/:publicationId/times',
      'POST :id/merge',
      'POST :id/publications/:publicationId/channels/:channelId/replace-schedule',
      'POST :id/publications/:publicationId/publish-now-stream',
      'POST :id/publish-now-stream',
      'POST :id/resume-stream',
      'POST :id/schedule-stream',
    ]);
  });

  // A new changing route must be put in one of the two lists on purpose.
  it('leaves open only admission and routes that touch neither placements nor posts', () => {
    expect(changingRoutes().open).toEqual([
      // Its title, link counters and bot message do not meet a job's writes.
      'PATCH :id/title',
      'POST :id/refresh-invite-links',
      // Admission of a job refuses a busy plan itself.
      'POST :id/resume-jobs',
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
  const scheduling = { remove: jest.fn().mockResolvedValue({ removed: true }) };
  const plans = {
    mergeHistorical: jest.fn().mockResolvedValue({ merged: true }),
  };
  const admission = {
    createAndSchedule: jest.fn().mockResolvedValue({ admitted: 'new' }),
    resume: jest.fn().mockResolvedValue({ admitted: 'draft' }),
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
    ],
    exports: [WorkspaceService],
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
        {
          provide: CrossPromotionScheduleAdmissionService,
          useValue: admission,
        },
      ],
    })
      .overrideProvider(PrismaService)
      .useValue({ workspaceJob: { findFirst: findJob } })
      .overrideProvider(WorkspaceJobRunner)
      .useValue({ wake: jest.fn() })
      .overrideProvider(WorkspaceJobRetentionService)
      .useValue({})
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
    signedIn = true;
    jest.clearAllMocks();
  });

  it('changes a plan that no job holds', async () => {
    await http()
      .delete('/cross-promotion-plans/plan-1')
      .expect(200, { removed: true });
    expect(scheduling.remove).toHaveBeenCalledWith('user-1', 'plan-1');
  });

  it('refuses to change a plan that a job holds and names the job', async () => {
    busy.set('plan-1', 'job-7');

    await http()
      .delete('/cross-promotion-plans/plan-1')
      .expect(409, refusal('job-7'));
    expect(scheduling.remove).not.toHaveBeenCalled();
  });

  it('answers a stream route with the refusal before any stream begins', async () => {
    busy.set('plan-1', 'job-7');

    await http()
      .post('/cross-promotion-plans/plan-1/resume-stream')
      .expect('Content-Type', /json/)
      .expect(409, refusal('job-7'));
    expect(stream.stream).not.toHaveBeenCalled();

    await http()
      .post('/cross-promotion-plans/plan-2/resume-stream')
      .expect(200, { stream: true });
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

    // Admission itself refuses a busy plan, so no guard stands before it.
    busy.set('plan-1', 'job-7');
    await http()
      .post('/cross-promotion-plans/plan-1/resume-jobs')
      .set('Idempotency-Key', 'key-00000002')
      .expect(202, { admitted: 'draft' });
    expect(admission.resume).toHaveBeenCalledWith(
      'user-1',
      'plan-1',
      'key-00000002',
    );
  });

  it('asks who the caller is before it looks for a job', async () => {
    signedIn = false;
    busy.set('plan-1', 'job-7');

    await http().delete('/cross-promotion-plans/plan-1').expect(401);
    expect(findJob).not.toHaveBeenCalled();
  });
});
