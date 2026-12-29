import { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { RequestContextService } from '../../../common/request-context/request-context.service';
import { StreamResponseService } from '../../../common/stream/stream-response.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramUserAccountChannelsAdmissionService } from './telegram-user-account-channels-admission.service';
import { TelegramUserAccountsGuard } from './telegram-user-accounts.guard';
import { TelegramUserAccountsController } from './telegram-user-accounts.controller';
import { TelegramUserAccountsService } from './telegram-user-accounts.service';

describe('MTProto account HTTP authorization', () => {
  let app: INestApplication;
  let role = 'member';
  let permissions: string[] = [];
  const remove = jest.fn().mockResolvedValue({ removed: true });
  const startLogin = jest.fn().mockResolvedValue({ started: true });
  const update = jest.fn().mockResolvedValue({ updated: true });
  const prisma = {
    telegramUserAccountIntegration: {
      findFirst: jest.fn().mockResolvedValue({ assignedMemberId: 'member' }),
    },
    workspaceMember: {
      findFirst: jest.fn(({ where }: { where: { workspaceId?: string } }) =>
        Promise.resolve(
          where.workspaceId && where.workspaceId !== 'workspace'
            ? null
            : {
                id: 'member',
                workspaceId: 'workspace',
                role,
                roleDefinition: {
                  id: 'role',
                  version: 1,
                  mode: 'ALLOWLIST',
                  permissions: permissions.map((permissionKey) => ({
                    permissionKey,
                  })),
                },
              },
        ),
      ),
    },
  };
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [TelegramUserAccountsController],
      providers: [
        WorkspaceAuthorizationService,
        TelegramUserAccountsGuard,
        { provide: PrismaService, useValue: prisma },
        { provide: RequestContextService, useValue: { set: jest.fn() } },
        { provide: StreamResponseService, useValue: {} },
        {
          provide: TelegramUserAccountChannelsAdmissionService,
          useValue: {},
        },
        {
          provide: TelegramUserAccountsService,
          useValue: { remove, startLogin, update },
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          context.switchToHttp().getRequest<{ user: { sub: string } }>().user =
            { sub: 'user' };
          return true;
        },
      })
      .compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterAll(async () => app.close());
  beforeEach(() => {
    role = 'member';
    permissions = [];
    remove.mockClear();
    prisma.telegramUserAccountIntegration.findFirst.mockResolvedValue({
      assignedMemberId: 'member',
    });
  });
  const del = (workspace = 'workspace') =>
    request(app.getHttpServer())
      .delete('/telegram-user-accounts/account')
      .set('x-workspace-id', workspace);
  it('refuses deletion for a role without MTProto management permission', async () => {
    await del().expect(403);
    expect(remove).not.toHaveBeenCalled();
  });
  it.each(['import', 'import-stream'])(
    'tells a page opened before the job that %s is retired',
    async (path) => {
      role = 'owner';
      const { body } = await request(app.getHttpServer())
        .post(`/telegram-user-accounts/account/channels/${path}`)
        .send({ channels: [{ telegramChannelId: '-1001' }] })
        .expect(410);
      expect(body).toMatchObject({ code: 'TELEGRAM_CHANNEL_IMPORT_RETIRED' });
    },
  );
  it.each([
    ['post', '/telegram-user-accounts'],
    ['patch', '/telegram-user-accounts/account'],
    ['post', '/telegram-user-accounts/account/login/start'],
    ['post', '/telegram-user-accounts/account/login/code'],
    ['post', '/telegram-user-accounts/account/login/password'],
    ['post', '/telegram-user-accounts/account/login/qr-stream'],
    ['post', '/telegram-user-accounts/account/check'],
    ['post', '/telegram-user-accounts/account/sync-dialogs'],
    ['post', '/telegram-user-accounts/account/sync-dialogs-stream'],
    ['post', '/telegram-user-accounts/account/channels/import'],
    ['post', '/telegram-user-accounts/account/channels/import-stream'],
    ['post', '/telegram-user-accounts/account/channels/import-jobs'],
  ] as const)('refuses %s %s without permission', async (method, path) => {
    await request(app.getHttpServer())
      [method](path)
      .set('x-workspace-id', 'workspace')
      .send({})
      .expect(403);
  });
  it('allows an assigned account manager', async () => {
    permissions = ['mtproto.manageOwn'];
    await del().expect(200);
  });
  it('allows permitted update and login for an assigned account', async () => {
    permissions = ['mtproto.manageOwn'];
    const http = request(app.getHttpServer());
    await http
      .patch('/telegram-user-accounts/account')
      .set('x-workspace-id', 'workspace')
      .send({ label: 'New' })
      .expect(200);
    await http
      .post('/telegram-user-accounts/account/login/start')
      .set('x-workspace-id', 'workspace')
      .send({})
      .expect(201);
    expect(update).toHaveBeenCalled();
    expect(startLogin).toHaveBeenCalled();
  });
  it('reserves workspace publication priority for managers of all accounts', async () => {
    permissions = ['mtproto.manageOwn'];
    const http = request(app.getHttpServer());
    await http
      .patch('/telegram-user-accounts/account')
      .set('x-workspace-id', 'workspace')
      .send({ isPriorityPublisher: true })
      .expect(403);
    permissions = ['mtproto.manageAny'];
    await http
      .patch('/telegram-user-accounts/account')
      .set('x-workspace-id', 'workspace')
      .send({ isPriorityPublisher: true })
      .expect(200);
  });
  it('does not allow own permission to reassign an account', async () => {
    permissions = ['mtproto.manageOwn'];
    await request(app.getHttpServer())
      .patch('/telegram-user-accounts/account')
      .set('x-workspace-id', 'workspace')
      .send({ assignedMemberId: 'other' })
      .expect(403);
  });
  it('does not allow own permission to manage unassigned or another member account', async () => {
    permissions = ['mtproto.manageOwn'];
    prisma.telegramUserAccountIntegration.findFirst.mockResolvedValue({
      assignedMemberId: 'other',
    });
    await del().expect(403);
    expect(remove).not.toHaveBeenCalled();
    prisma.telegramUserAccountIntegration.findFirst.mockResolvedValue({
      assignedMemberId: null,
    });
    await del().expect(403);
  });
  it('permits a manager to delete another member account in the selected workspace', async () => {
    permissions = ['mtproto.manageAny'];
    prisma.telegramUserAccountIntegration.findFirst.mockResolvedValue({
      assignedMemberId: 'other',
    });
    await del().expect(200);
    expect(
      prisma.telegramUserAccountIntegration.findFirst,
    ).toHaveBeenLastCalledWith({
      where: { id: 'account', workspaceId: 'workspace' },
      select: { assignedMemberId: true },
    });
  });
  it('does not find a foreign account in the selected workspace', async () => {
    role = 'owner';
    prisma.telegramUserAccountIntegration.findFirst.mockResolvedValue(null);
    await del().expect(404);
    expect(remove).not.toHaveBeenCalled();
  });
  it('allows the workspace owner and denies a foreign workspace', async () => {
    role = 'owner';
    await del().expect(200);
    await del('foreign').expect(403);
  });
});
