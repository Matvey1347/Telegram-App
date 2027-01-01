import {
  type ExecutionContext,
  type INestApplication,
  NotFoundException,
  Scope,
} from '@nestjs/common';
import type { InjectionToken } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../../prisma/prisma.service';
import { RequestContextService } from '../../../common/request-context/request-context.service';
import request from 'supertest';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { StreamResponseService } from '../../../common/stream/stream-response.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramChannelGptContextExporter } from './telegram-channel-gpt-context-exporter.service';
import { TelegramChannelPostGroupsController } from './telegram-channel-post-groups.controller';
import { TelegramChannelPostJobsController } from './telegram-channel-post-jobs.controller';
import { TelegramChannelRescheduleAdmissionService } from './telegram-channel-reschedule-admission.service';
import { TelegramFileImportAdmissionService } from './telegram-file-import-admission.service';
import { TelegramPostsActionAdmissionService } from './telegram-posts-action-admission.service';
import { TelegramPostScheduleBatchAdmissionService } from './telegram-post-schedule-batch-admission.service';
import { TelegramChannelsController } from './telegram-channels.controller';
import { TelegramChannelsService } from './telegram-channels.service';
import { TelegramManagedPostRecoveryController } from './telegram-managed-post-recovery.controller';
import { TelegramManagedPostRecoverySnapshotService } from './telegram-managed-post-recovery-snapshot.service';
import { TelegramManagedPostScheduledResetService } from './telegram-managed-post-scheduled-reset.service';
import { TelegramPostCalendarPlannerController } from './telegram-post-calendar-planner.controller';
import { TelegramPostCalendarPlannerService } from './telegram-post-calendar-planner.service';

const role = (keys: string[]) => ({
  id: 'r',
  version: 1,
  mode: 'ALLOWLIST',
  permissions: keys.map((permissionKey) => ({ permissionKey })),
});
// Membership rows read by the real WorkspaceAuthorizationService.
const memberships = [
  {
    userId: 'owner',
    workspaceId: 'ws-a',
    role: 'owner',
    roleDefinition: role([]),
  },
  {
    userId: 'scheduler',
    workspaceId: 'ws-a',
    role: 'member',
    roleDefinition: role(['posts.schedule']),
  },
  {
    userId: 'publisher',
    workspaceId: 'ws-a',
    role: 'member',
    roleDefinition: role(['posts.publish']),
  },
  {
    userId: 'editor',
    workspaceId: 'ws-a',
    role: 'member',
    roleDefinition: role(['posts.editAny']),
  },
  {
    userId: 'remover',
    workspaceId: 'ws-a',
    role: 'member',
    roleDefinition: role(['posts.deleteAny']),
  },
  {
    userId: 'creator',
    workspaceId: 'ws-a',
    role: 'member',
    roleDefinition: role(['posts.create']),
  },
  {
    userId: 'otherOwner',
    workspaceId: 'ws-b',
    role: 'owner',
    roleDefinition: role([]),
  },
  // One user, different roles in two workspaces.
  {
    userId: 'multi',
    workspaceId: 'ws-a',
    role: 'member',
    roleDefinition: role(['posts.schedule']),
  },
  {
    userId: 'multi',
    workspaceId: 'ws-b',
    role: 'member',
    roleDefinition: role(['posts.publish']),
  },
].map((m, i) => ({ id: `m${i}`, ...m }));
const fakePrisma = {
  workspaceMember: {
    findFirst: async ({ where }: any) =>
      memberships.find(
        (m) =>
          m.userId === where.userId &&
          (!where.workspaceId || m.workspaceId === where.workspaceId),
      ) ?? null,
  },
};

const calls: string[] = [];
// Channels and groups belong to ws-a. The stub resolves the caller's workspace
// through the real authorization service, like the real lookups do.
const spy = (name: string, auth: () => WorkspaceAuthorizationService) =>
  jest.fn(async (userId: string) => {
    const { workspaceId } = await auth().context(userId);
    if (workspaceId !== 'ws-a') throw new NotFoundException();
    calls.push(name);
    return { ok: true };
  });

describe('scheduling routes enforce workspace permissions over HTTP', () => {
  let app: INestApplication;
  // Request-scoped like the real authorization service they share.
  const scoped = (
    token: InjectionToken,
    build: (a: WorkspaceAuthorizationService) => object,
  ) => ({
    provide: token,
    scope: Scope.REQUEST,
    inject: [WorkspaceAuthorizationService],
    useFactory: build,
  });

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [
        TelegramChannelsController,
        TelegramChannelPostGroupsController,
        TelegramManagedPostRecoveryController,
        TelegramPostCalendarPlannerController,
        TelegramChannelPostJobsController,
      ],
      providers: [
        WorkspaceAuthorizationService,
        RequestContextService,
        { provide: PrismaService, useValue: fakePrisma },
        scoped(TelegramChannelsService, (a) => ({
          scheduleManagedPost: spy('schedule', () => a),
          scheduleManagedPostForUser: spy('schedule', () => a),
        })),
        scoped(TelegramPostCalendarPlannerService, (a) => ({
          apply: spy('apply', () => a),
          rerollDay: spy('reroll', () => a),
        })),
        { provide: TelegramManagedPostScheduledResetService, useValue: {} },
        scoped(TelegramChannelRescheduleAdmissionService, (a) => ({
          admit: spy('rescheduleJob', () => a),
        })),
        scoped(TelegramPostScheduleBatchAdmissionService, (a) => ({
          admit: spy('batchJob', () => a),
          admitSequence: spy('sequence', () => a),
        })),
        scoped(TelegramPostsActionAdmissionService, (a) => ({
          publishGroup: spy('publishGroup', () => a),
          resetGroup: spy('resetGroup', () => a),
          deletePosts: spy('deletePosts', () => a),
        })),
        scoped(TelegramFileImportAdmissionService, (a) => ({
          posts: spy('importPosts', () => a),
          groups: spy('importGroups', () => a),
        })),
        { provide: TelegramChannelGptContextExporter, useValue: {} },
        { provide: TelegramManagedPostRecoverySnapshotService, useValue: {} },
        {
          provide: StreamResponseService,
          useValue: {
            stream: async (res: any, o: any) =>
              res.status(201).json(await o.action(() => undefined)),
          },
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
    // Keep one loopback listener for the suite; otherwise Supertest opens and
    // closes it per request and responses can come from another local service.
    await app.listen(0, '127.0.0.1');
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
    [
      'batch-job',
      '/telegram-channels/c1/managed-posts/schedule-batch-jobs',
      'batchJob',
    ],
    [
      'sequence-job',
      '/telegram-channels/post-groups/g1/schedule-sequence-jobs',
      'sequence',
    ],
    [
      'reschedule-job',
      '/telegram-channels/c1/managed-posts/reschedule-jobs',
      'rescheduleJob',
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
  const post = (
    url: string,
    user: string,
    workspace?: string,
    body: object = {},
  ) =>
    request(app.getHttpServer())
      .post(url)
      .set('x-user', user)
      .set('x-workspace-id', workspace ?? '')
      .send(body);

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

  it.each(routes)(
    '%s: one user, different roles per workspace',
    async (_n, url, call) => {
      // Scheduler in ws-a, publish-only in ws-b.
      expect((await post(url, 'multi', 'ws-a')).status).toBeLessThan(300);
      expect(calls).toEqual([call]);
      await post(url, 'multi', 'ws-b').expect(403);
      // Not a member of ws-a at all.
      await post(url, 'otherOwner', 'ws-a').expect(403);
      expect(calls).toEqual([call]);
    },
  );

  it.each([
    ['c1/managed-posts/schedule-batch', 'SCHEDULE_BATCH'],
    ['c1/managed-posts/schedule-batch-stream', 'SCHEDULE_BATCH'],
    ['post-groups/g1/schedule-sequence', 'SCHEDULE_SEQUENCE'],
    ['post-groups/g1/schedule-sequence-stream', 'SCHEDULE_SEQUENCE'],
    ['post-groups/g1/publish-all', 'GROUP_ACTION'],
    ['post-groups/g1/reset-drafts-stream', 'GROUP_ACTION'],
    ['c1/managed-posts/delete-batch-stream', 'DELETE_STREAM'],
    ['c1/managed-posts/import-stream', 'IMPORT'],
    ['c1/managed-posts/import', 'IMPORT'],
    ['post-groups/import-stream', 'IMPORT'],
    ['c1/managed-posts/reschedule-all', 'RESCHEDULE'],
    ['c1/managed-posts/reschedule-all-stream', 'RESCHEDULE'],
  ])(
    '%s tells an out of date page to refresh and schedules nothing',
    async (route, name) => {
      const res = await post(`/telegram-channels/${route}`, 'scheduler');
      expect(res.status).toBe(410);
      expect(res.body).toMatchObject({
        code: `TELEGRAM_POST_${name}_RETIRED`,
      });
      expect(calls).toEqual([]);
    },
  );

  it.each([
    ['post-groups/g1/publish-jobs', 'publisher', 'publishGroup'],
    ['post-groups/g1/reset-jobs', 'editor', 'resetGroup'],
    ['c1/managed-posts/delete-jobs', 'remover', 'deletePosts'],
  ])('%s asks for the right of the same action', async (route, who, call) => {
    const url = `/telegram-channels/${route}`;
    for (const user of ['publisher', 'editor', 'remover', 'scheduler'])
      if (user !== who) await post(url, user).expect(403);
    expect(calls).toEqual([]);
    await post(url, who).expect(202);
    expect(calls).toEqual([call]);
  });

  it('takes an import from whoever may create posts', async () => {
    const posts = '/telegram-channels/c1/managed-posts/import-jobs';
    const groups = '/telegram-channels/c1/post-groups/import-jobs';
    const body = { groups: [{ title: 'G' }] };
    await post(posts, 'editor').expect(403);
    await post(groups, 'editor', '', body).expect(403);
    await post(posts, 'creator').expect(202);
    await post(groups, 'creator', '', body).expect(202);
    // Taking posts into a group is an edit of them.
    await post(groups, 'creator', '', {
      groups: [{ title: 'G', postIds: ['p1'] }],
    }).expect(403);
    expect(calls).toEqual(['importPosts', 'importGroups']);
  });

  it('consistently refuses scheduling without permission over HTTP', async () => {
    for (let i = 0; i < 300; i++) {
      await post(
        '/telegram-channels/c1/managed-posts/schedule-batch-jobs',
        'multi',
        'ws-b',
      )
        .timeout({ response: 1500, deadline: 2000 })
        .expect(403);
    }
    expect(calls).toEqual([]);
  }, 30000);
});
