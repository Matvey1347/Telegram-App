import { type ExecutionContext, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { WorkspaceRole } from '@prisma/client';
import { WORKSPACE_ROLE_PRESETS } from '@telegram-system/shared';
import request from 'supertest';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { RequestContextService } from '../../../common/request-context/request-context.service';
import { StreamResponseService } from '../../../common/stream/stream-response.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { MutualPromotionFoldersController } from '../mutual-promotion-folders/mutual-promotion-folders.controller';
import { MutualPromotionCommandService } from '../mutual-promotion-folders/mutual-promotion-command.service';
import { MutualPromotionExpenseService } from '../mutual-promotion-folders/mutual-promotion-expense.service';
import { MutualPromotionInviteLinkEditService } from '../mutual-promotion-folders/mutual-promotion-invite-link-edit.service';
import { MutualPromotionInviteLinkImportService } from '../mutual-promotion-folders/mutual-promotion-invite-link-import.service';
import { MutualPromotionReadService } from '../mutual-promotion-folders/mutual-promotion-read.service';
import { CrossPromotionPlanBotNotificationService } from './cross-promotion-plan-bot-notification.service';
import { CrossPromotionPlanDraftService } from './cross-promotion-plan-draft.service';
import { CrossPromotionPlanHoldService } from './cross-promotion-plan-hold.service';
import { CrossPromotionPlanSchedulingService } from './cross-promotion-plan-scheduling.service';
import { CrossPromotionPlansController } from './cross-promotion-plans.controller';
import { CrossPromotionPlansService } from './cross-promotion-plans.service';
import { CrossPromotionPublicationTimeMoveService } from './cross-promotion-publication-time-move.service';
import { CrossPromotionRemovalAdmissionService } from './cross-promotion-removal-admission.service';
import { CrossPromotionScheduleAdmissionService } from './cross-promotion-schedule-admission.service';

describe('VP scheduling HTTP permissions', () => {
  let app: INestApplication;
  let role:
    | 'owner'
    | 'allowed'
    | 'restricted'
    | 'own'
    | 'scheduler'
    | 'seller' = 'restricted';
  let planOwner: string | null = 'user';
  const finishedRemoval = jest.fn().mockResolvedValue(null);
  const remove = jest.fn().mockResolvedValue({ removed: true });
  const folderCreate = jest.fn().mockResolvedValue({ id: 'folder' });
  const folderCancel = jest.fn().mockResolvedValue({ cancelled: true });
  const createAndSchedule = jest.fn().mockResolvedValue({ admitted: true });
  const resume = jest.fn().mockResolvedValue({ admitted: true });
  const findFirst = jest.fn(
    ({ where }: { where: { workspaceId?: string } }) => {
      if (where.workspaceId === 'foreign') return null;
      return {
        id: 'member',
        workspaceId: 'w1',
        role: role === 'owner' ? WorkspaceRole.owner : WorkspaceRole.member,
        roleDefinition: {
          id: 'r',
          version: 1,
          mode: 'ALLOWLIST',
          permissions:
            role === 'allowed'
              ? [
                  'posts.schedule',
                  'advertising.create',
                  'advertising.editAny',
                ].map((permissionKey) => ({ permissionKey }))
              : role === 'scheduler'
                ? ['posts.schedule', 'advertising.editOwn'].map(
                    (permissionKey) => ({ permissionKey }),
                  )
                : role === 'seller'
                  ? WORKSPACE_ROLE_PRESETS.find(
                      ({ id }) => id === 'seller',
                    )!.permissionKeys.map((permissionKey) => ({
                      permissionKey,
                    }))
                  : role === 'own'
                    ? [{ permissionKey: 'advertising.deleteOwn' }]
                    : [],
        },
      };
    },
  );
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [
        CrossPromotionPlansController,
        MutualPromotionFoldersController,
      ],
      providers: [
        WorkspaceAuthorizationService,
        {
          provide: MutualPromotionCommandService,
          useValue: { create: folderCreate, cancel: folderCancel },
        },
        { provide: MutualPromotionExpenseService, useValue: {} },
        { provide: MutualPromotionInviteLinkEditService, useValue: {} },
        { provide: MutualPromotionInviteLinkImportService, useValue: {} },
        { provide: MutualPromotionReadService, useValue: {} },
        {
          provide: PrismaService,
          useValue: {
            workspaceMember: { findFirst },
            crossPromotionPlan: {
              findFirst: jest.fn(
                () => planOwner && { createdByUserId: planOwner },
              ),
            },
            workspaceJob: { findFirst: finishedRemoval },
            mutualPromotionFolder: {
              findFirst: jest.fn(() => ({ createdByUserId: planOwner })),
            },
          },
        },
        { provide: RequestContextService, useValue: { set: jest.fn() } },
        { provide: CrossPromotionPlansService, useValue: {} },
        { provide: CrossPromotionPlanSchedulingService, useValue: {} },
        {
          provide: CrossPromotionRemovalAdmissionService,
          useValue: { remove },
        },
        { provide: StreamResponseService, useValue: {} },
        { provide: CrossPromotionPlanBotNotificationService, useValue: {} },
        { provide: CrossPromotionPlanDraftService, useValue: {} },
        { provide: CrossPromotionPublicationTimeMoveService, useValue: {} },
        {
          provide: CrossPromotionPlanHoldService,
          useValue: {
            hold: jest.fn().mockResolvedValue(() => Promise.resolve()),
          },
        },
        {
          provide: CrossPromotionScheduleAdmissionService,
          useValue: { createAndSchedule, resume },
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          context.switchToHttp().getRequest<{ user: object }>().user = {
            sub: 'user',
          };
          return true;
        },
      })
      .compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterAll(() => app.close());
  beforeEach(() => createAndSchedule.mockClear());
  const schedule = (workspace = 'w1') =>
    request(app.getHttpServer() as Parameters<typeof request>[0])
      .post('/cross-promotion-plans/schedule-jobs')
      .set('x-workspace-id', workspace)
      .send({ title: 'VP' });

  it.each(['owner', 'allowed', 'seller'] as const)(
    'accepts scheduling for %s',
    async (value) => {
      role = value;
      await schedule().expect(202);
      expect(createAndSchedule).toHaveBeenCalledTimes(1);
    },
  );
  it('requires plan creation permission in addition to scheduling', async () => {
    role = 'scheduler';
    await schedule().expect(403);
    expect(createAndSchedule).not.toHaveBeenCalled();
  });
  it('refuses scheduling another member’s plan when only editOwn is granted', async () => {
    role = 'scheduler';
    planOwner = 'another';
    await request(app.getHttpServer() as Parameters<typeof request>[0])
      .post('/cross-promotion-plans/plan-1/resume-jobs')
      .set('x-workspace-id', 'w1')
      .expect(403);
    expect(resume).not.toHaveBeenCalled();
    planOwner = 'user';
  });
  it('refuses a restricted role before creating the plan or job', async () => {
    role = 'restricted';
    await schedule().expect(403);
    expect(createAndSchedule).not.toHaveBeenCalled();
  });
  it.each([
    ['post', '/cross-promotion-plans/plan-1/resume-jobs'],
    ['patch', '/cross-promotion-plans/plan-1/publications/p1/times'],
    [
      'patch',
      '/cross-promotion-plans/plan-1/publications/p1/channels/c1/schedule',
    ],
    [
      'post',
      '/cross-promotion-plans/plan-1/publications/p1/channels/c1/replace-schedule',
    ],
    [
      'post',
      '/cross-promotion-plans/plan-1/publications/p1/publish-now-stream',
    ],
    ['delete', '/cross-promotion-plans/plan-1'],
  ] as const)(
    'refuses restricted role on %s %s before mutations',
    async (method, path) => {
      role = 'restricted';
      const http = request(
        app.getHttpServer() as Parameters<typeof request>[0],
      );
      await http[method](path).set('x-workspace-id', 'w1').send({}).expect(403);
      expect(createAndSchedule).not.toHaveBeenCalled();
    },
  );
  it('permits deleting an own plan but refuses another member’s plan', async () => {
    role = 'own';
    const http = request(app.getHttpServer() as Parameters<typeof request>[0]);
    planOwner = 'user';
    await http
      .delete('/cross-promotion-plans/plan-1')
      .set('x-workspace-id', 'w1')
      .expect(202);
    expect(remove).toHaveBeenCalledTimes(1);
    planOwner = 'another';
    await http
      .delete('/cross-promotion-plans/plan-2')
      .set('x-workspace-id', 'w1')
      .expect(403);
    expect(remove).toHaveBeenCalledTimes(1);
    planOwner = 'user';
  });
  it('lets the author repeat a finished removal, and nobody else', async () => {
    role = 'own';
    planOwner = null;
    const repeat = () =>
      request(app.getHttpServer() as Parameters<typeof request>[0])
        .delete('/cross-promotion-plans/plan-1')
        .set('x-workspace-id', 'w1');
    await repeat().expect(403);
    finishedRemoval.mockResolvedValueOnce({ id: 'job-1' });
    await repeat().expect(202);
    expect(finishedRemoval).toHaveBeenLastCalledWith({
      where: expect.objectContaining({
        workspaceId: 'w1',
        actorUserId: 'user',
        subjectId: 'plan-1',
        status: 'SUCCEEDED',
      }) as object,
      select: { id: true },
    });
    planOwner = 'user';
  });
  it('protects folder creation, activation and cancellation at the HTTP boundary', async () => {
    const http = request(app.getHttpServer() as Parameters<typeof request>[0]);
    role = 'restricted';
    await http
      .post('/mutual-promotion-folders')
      .set('x-workspace-id', 'w1')
      .send({})
      .expect(403);
    await http
      .post('/mutual-promotion-folders/f1/activate')
      .set('x-workspace-id', 'w1')
      .expect(403);
    await http
      .post('/mutual-promotion-folders/f1/cancel')
      .set('x-workspace-id', 'w1')
      .expect(403);
    expect(folderCreate).not.toHaveBeenCalled();
    expect(folderCancel).not.toHaveBeenCalled();
    role = 'allowed';
    await http
      .post('/mutual-promotion-folders/f1/cancel')
      .set('x-workspace-id', 'w1')
      .expect(201);
    expect(folderCancel).toHaveBeenCalledTimes(1);
  });
  it('refuses a foreign workspace even for an owner', async () => {
    role = 'owner';
    await schedule('foreign').expect(403);
    expect(createAndSchedule).not.toHaveBeenCalled();
  });
});
