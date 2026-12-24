import {
  type ExecutionContext,
  ForbiddenException,
  type INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramAdSalesDraftsController } from './telegram-ad-sales-drafts.controller';
import { TelegramAdSalesDraftsService } from './telegram-ad-sales-drafts.service';
import { TelegramAdSalesHttpAuthorizationService } from './telegram-ad-sales-http-authorization.service';

type Row = Record<string, unknown> & { id: string };

/** Local acceptance of the public HTTP API: two owners, a limited member and
 * a member of another workspace. Real controller, guard wiring and service. */
describe('ad sale drafts public API', () => {
  const workspaces: Record<string, string> = {
    owner1: 'w1',
    owner2: 'w1',
    limited: 'w1',
    stranger: 'w2',
  };
  const canCreate = new Set(['owner1', 'owner2', 'stranger']);
  let app: INestApplication;
  let rows: Row[];

  beforeEach(async () => {
    rows = [];
    let seq = 0;
    const match = (r: Row, w: Record<string, unknown>) =>
      Object.entries(w).every(([k, v]) => r[k] === v);
    const prisma = {
      telegramAdSaleDraft: {
        findMany: ({ where }: { where: Record<string, unknown> }) =>
          Promise.resolve(rows.filter((r) => match(r, where))),
        findFirst: ({ where }: { where: Record<string, unknown> }) =>
          Promise.resolve(rows.find((r) => match(r, where)) ?? null),
        upsert: ({
          where,
          create,
          update,
        }: {
          where: { workspaceId_createdByUserId: Record<string, unknown> };
          create: Record<string, unknown>;
          update: Record<string, unknown>;
        }) => {
          const hit = rows.find((r) =>
            match(r, where.workspaceId_createdByUserId),
          );
          if (hit) return Promise.resolve(Object.assign(hit, update));
          const row = { ...create, id: `d${++seq}`, updatedAt: seq } as Row;
          rows.push(row);
          return Promise.resolve(row);
        },
        create: ({ data }: { data: Record<string, unknown> }) => {
          const row = { ...data, id: `d${++seq}`, updatedAt: seq } as Row;
          rows.push(row);
          return Promise.resolve(row);
        },
        updateMany: ({
          where,
          data,
        }: {
          where: Record<string, unknown>;
          data: Record<string, unknown>;
        }) => {
          const hit = rows.filter((r) => match(r, where));
          hit.forEach((r) => Object.assign(r, data));
          return Promise.resolve({ count: hit.length });
        },
        findUniqueOrThrow: ({ where }: { where: { id: string } }) =>
          Promise.resolve(rows.find((r) => r.id === where.id)),
        deleteMany: ({ where }: { where: Record<string, unknown> }) => {
          const hit = rows.filter((r) => match(r, where));
          hit.forEach((r) => rows.splice(rows.indexOf(r), 1));
          return Promise.resolve({ count: hit.length });
        },
      },
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [TelegramAdSalesDraftsController],
      providers: [
        TelegramAdSalesDraftsService,
        TelegramAdSalesHttpAuthorizationService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: WorkspaceService,
          useValue: {
            resolveWorkspaceIdForUser: (u: string) =>
              Promise.resolve(workspaces[u]),
          },
        },
        {
          provide: WorkspaceAuthorizationService,
          useValue: {
            require: (u: string) =>
              canCreate.has(u)
                ? Promise.resolve({ workspaceId: workspaces[u] })
                : Promise.reject(new ForbiddenException()),
          },
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (ctx: ExecutionContext) => {
          const req = ctx.switchToHttp().getRequest<{
            headers: Record<string, string>;
            user?: { sub: string };
          }>();
          const sub = req.headers['x-user'];
          if (!sub) return false;
          req.user = { sub };
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
    await app.init();
  });

  afterEach(() => app.close());

  const as = (user: string) => ({ 'x-user': user });
  const idOf = (res: { body: unknown }) => (res.body as { id: string }).id;
  const body = (title: string) => ({ title, payload: { title } });

  it('keeps two owners autosaves separate through create/read/update/delete', async () => {
    const http = app.getHttpServer() as App;
    const a = await request(http)
      .post('/telegram-ad-sales/drafts')
      .set(as('owner1'))
      .send(body('A'));
    const b = await request(http)
      .post('/telegram-ad-sales/drafts')
      .set(as('owner2'))
      .send(body('B'));
    expect([a.status, b.status]).toEqual([201, 201]);
    await request(http)
      .patch(`/telegram-ad-sales/drafts/${idOf(a)}`)
      .set(as('owner1'))
      .send(body('A2'))
      .expect(200);
    const l1 = await request(http)
      .get('/telegram-ad-sales/drafts')
      .set(as('owner1'));
    const l2 = await request(http)
      .get('/telegram-ad-sales/drafts')
      .set(as('owner2'));
    expect(l1.body).toMatchObject([{ id: idOf(a), title: 'A2' }]);
    expect(l2.body).toMatchObject([{ id: idOf(b), title: 'B' }]);
    await request(http)
      .patch(`/telegram-ad-sales/drafts/${idOf(a)}`)
      .set(as('owner2'))
      .send(body('hack'))
      .expect(404);
    await request(http)
      .delete(`/telegram-ad-sales/drafts/${idOf(a)}`)
      .set(as('owner2'))
      .expect(404);
    await request(http)
      .delete(`/telegram-ad-sales/drafts/${idOf(b)}`)
      .set(as('owner2'))
      .expect(200);
    expect(rows).toHaveLength(1);
  });

  it('gives the limited member no access and leaves existing drafts untouched', async () => {
    const http = app.getHttpServer() as App;
    const a = await request(http)
      .post('/telegram-ad-sales/drafts')
      .set(as('owner1'))
      .send(body('A'));
    const limited = as('limited');
    await request(http)
      .get('/telegram-ad-sales/drafts')
      .set(limited)
      .expect(403);
    await request(http)
      .post('/telegram-ad-sales/drafts')
      .set(limited)
      .send(body('x'))
      .expect(403);
    await request(http)
      .patch(`/telegram-ad-sales/drafts/${idOf(a)}`)
      .set(limited)
      .send(body('x'))
      .expect(403);
    await request(http)
      .delete(`/telegram-ad-sales/drafts/${idOf(a)}`)
      .set(limited)
      .expect(403);
    expect(rows).toMatchObject([{ id: idOf(a), title: 'A' }]);
  });

  it('rejects anonymous calls and hides drafts from another workspace', async () => {
    const http = app.getHttpServer() as App;
    const a = await request(http)
      .post('/telegram-ad-sales/drafts')
      .set(as('owner1'))
      .send(body('A'));
    await request(http).get('/telegram-ad-sales/drafts').expect(403);
    const other = await request(http)
      .get('/telegram-ad-sales/drafts')
      .set(as('stranger'));
    expect(other.body).toEqual([]);
    await request(http)
      .patch(`/telegram-ad-sales/drafts/${idOf(a)}`)
      .set(as('stranger'))
      .send(body('x'))
      .expect(404);
    await request(http)
      .delete(`/telegram-ad-sales/drafts/${idOf(a)}`)
      .set(as('stranger'))
      .expect(404);
    expect(rows).toHaveLength(1);
  });
});
