import {
  ForbiddenException,
  type ExecutionContext,
  type INestApplication,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hasWorkspacePermission } from '@telegram-system/shared';
import request from 'supertest';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { StreamResponseService } from '../../../common/stream/stream-response.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramChannelGptContextExporter } from './telegram-channel-gpt-context-exporter.service';
import { TelegramChannelPostGroupsController } from './telegram-channel-post-groups.controller';
import { TelegramChannelsController } from './telegram-channels.controller';
import { TelegramChannelsService } from './telegram-channels.service';
import { TelegramManagedPostRecoveryController } from './telegram-managed-post-recovery.controller';
import { TelegramManagedPostRecoverySnapshotService } from './telegram-managed-post-recovery-snapshot.service';
import { TelegramManagedPostScheduledResetService } from './telegram-managed-post-scheduled-reset.service';
import { TelegramPostCalendarPlannerController } from './telegram-post-calendar-planner.controller';
import { TelegramPostCalendarPlannerService } from './telegram-post-calendar-planner.service';

type Member = { workspace: string; isOwner: boolean; permissionKeys: string[] };
// Role grants per test user; each user belongs to exactly one workspace.
const members: Record<string, Member> = {
  owner: { workspace: 'ws-a', isOwner: true, permissionKeys: [] },
  scheduler: {
    workspace: 'ws-a',
    isOwner: false,
    permissionKeys: ['posts.schedule'],
  },
  publisher: {
    workspace: 'ws-a',
    isOwner: false,
    permissionKeys: ['posts.publish'],
  },
  otherOwner: { workspace: 'ws-b', isOwner: true, permissionKeys: [] },
};
// Channels and groups live in ws-a; any other workspace gets a 404 from the
// service, as the real membership lookup does.
const owned = (userId: string, workspaceOf: string) => {
  if (members[userId].workspace !== workspaceOf) throw new NotFoundException();
  return { ok: true };
};

const ok = (userId: string) => owned(userId, 'ws-a');
const calls: string[] = [];
const spy = (name: string, fn: (u: string) => unknown) =>
  jest.fn(async (u: string) => {
    const result = fn(u);
    calls.push(name);
    return result;
  });

describe('scheduling routes enforce workspace permissions over HTTP', () => {
  let app: INestApplication;
  const svc = {
    scheduleManagedPost: spy('schedule', ok),
    scheduleManagedPostsBatch: spy('batch', ok),
    schedulePostGroupSequence: spy('sequence', ok),
    publishPostGroup: spy('publishAll', ok),
  };
  const planner = {
    apply: spy('apply', ok),
    rerollDay: spy('reroll', ok),
  };
  const reset = { rescheduleChannelScheduledPosts: spy('rescheduleAll', ok) };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [
        TelegramChannelsController,
        TelegramChannelPostGroupsController,
        TelegramManagedPostRecoveryController,
        TelegramPostCalendarPlannerController,
      ],
      providers: [
        { provide: TelegramChannelsService, useValue: svc },
        { provide: TelegramChannelGptContextExporter, useValue: {} },
        { provide: TelegramPostCalendarPlannerService, useValue: planner },
        { provide: TelegramManagedPostScheduledResetService, useValue: reset },
        { provide: TelegramManagedPostRecoverySnapshotService, useValue: {} },
        {
          provide: StreamResponseService,
          useValue: {
            stream: async (res: any, o: any) =>
              res.status(201).json(await o.action(() => undefined)),
          },
        },
        {
          provide: WorkspaceAuthorizationService,
          useFactory: () => ({
            require: async (userId: string, key: string) => {
              if (!hasWorkspacePermission(members[userId], key)) {
                throw new ForbiddenException(`Missing ${key}`);
              }
            },
          }),
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (ctx: ExecutionContext) => {
          const req = ctx.switchToHttp().getRequest();
          req.user = { sub: req.headers['x-user'] };
          return true;
        },
      })
      .compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterAll(() => app.close());
  beforeEach(() => {
    calls.length = 0;
  });

  const routes: Array<[string, string, string]> = [
    ['schedule', '/telegram-channels/c1/managed-posts/p1/schedule', 'schedule'],
    [
      'schedule-stream',
      '/telegram-channels/c1/managed-posts/p1/schedule-stream',
      'schedule',
    ],
    ['batch', '/telegram-channels/c1/managed-posts/schedule-batch', 'batch'],
    [
      'batch-stream',
      '/telegram-channels/c1/managed-posts/schedule-batch-stream',
      'batch',
    ],
    [
      'sequence',
      '/telegram-channels/post-groups/g1/schedule-sequence',
      'sequence',
    ],
    [
      'sequence-stream',
      '/telegram-channels/post-groups/g1/schedule-sequence-stream',
      'sequence',
    ],
    [
      'reschedule-all',
      '/telegram-channels/c1/managed-posts/reschedule-all',
      'rescheduleAll',
    ],
    [
      'reschedule-all-stream',
      '/telegram-channels/c1/managed-posts/reschedule-all-stream',
      'rescheduleAll',
    ],
    [
      'planner-apply',
      '/telegram-channels/c1/managed-posts/calendar-planner/apply',
      'apply',
    ],
    [
      'planner-reroll',
      '/telegram-channels/c1/managed-posts/calendar-planner/reroll-day',
      'reroll',
    ],
  ];
  const post = (url: string, user: string) =>
    request(app.getHttpServer()).post(url).set('x-user', user).send({});

  it.each(routes)('%s: 403 without posts.schedule', async (_n, url) => {
    await post(url, 'publisher').expect(403);
    expect(calls).toEqual([]);
  });

  it.each(routes)('%s: owner and scheduler succeed', async (_n, url, call) => {
    for (const user of ['owner', 'scheduler']) {
      const res = await post(url, user);
      expect(res.status).toBeLessThan(300);
    }
    expect(calls).toEqual([call, call]);
  });

  it.each(routes)('%s: other workspace owner is isolated', async (_n, url) => {
    await post(url, 'otherOwner').expect(404);
    expect(calls).toEqual([]);
  });

  it('publish-all requires posts.publish', async () => {
    const url = '/telegram-channels/post-groups/g1/publish-all';
    await post(url, 'scheduler').expect(403);
    expect(calls).toEqual([]);
    const res = await post(url, 'publisher');
    expect(res.status).toBeLessThan(300);
    expect(calls).toEqual(['publishAll']);
  });
});
