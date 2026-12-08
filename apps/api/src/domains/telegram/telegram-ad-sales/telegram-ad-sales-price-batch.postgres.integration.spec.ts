import { ResponseCacheService } from '../../../common/response-cache.service';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import {
  type ExecutionContext,
  type INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import type { ModuleRef } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type TelegramAdSalePlacement } from '@prisma/client';
import type { TelegramAdSalePriceBatchRequest } from '@telegram-system/shared';
import type { Request } from 'express';
import request from 'supertest';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { RequestContextService } from '../../../common/request-context/request-context.service';
import type { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramAdSalesHttpAuthorizationService } from './telegram-ad-sales-http-authorization.service';
import {
  updatePlacement,
  type PlacementEditArguments,
} from './telegram-ad-sales-placement-editing';
import { TelegramAdSalesPriceBatchAdmissionService } from './telegram-ad-sales-price-batch-admission.service';
import { TelegramAdSalesPriceBatchController } from './telegram-ad-sales-price-batch.controller';
import { TelegramAdSalesPriceBatchWorker } from './telegram-ad-sales-price-batch-worker.service';
import {
  claimPriceBatchStage,
  findNextPriceBatchWakeAt,
  failPriceBatchClaim,
} from './telegram-ad-sales-price-batch.store';
import { TelegramAdSalesService } from './telegram-ad-sales.service';

const connectionString = process.env.AD_SALES_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;
const bookedAt = new Date('2042-06-01T12:00:00Z');

integration('Atomic ordered advertising price batch in PostgreSQL', () => {
  let db: PrismaClient;
  let second: PrismaClient;
  beforeAll(() => {
    const url = new URL(connectionString!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !/^\/ad_sales_qa_[a-zA-Z0-9_]+$/.test(url.pathname)
    )
      throw new Error(
        'Explicit localhost ad_sales_qa_* scratch database required',
      );
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
    second = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  });
  afterAll(async () => {
    await Promise.all([db?.$disconnect(), second?.$disconnect()]);
  });

  async function createFixture(
    workspaceId: string,
    actorId: string,
    otherId: string,
  ) {
    const actorMember = await db.workspaceMember.create({
      data: { workspaceId, userId: actorId, role: 'owner' },
    });
    const otherMember = await db.workspaceMember.create({
      data: { workspaceId, userId: otherId, role: 'owner' },
    });
    const channel = await db.telegramChannel.create({
      data: { workspaceId, title: 'Price batch QA channel' },
    });
    const sale = await db.telegramAdSale.create({
      data: {
        workspaceId,
        title: 'QA sale',
        advertiserName: 'Buyer',
        settlementCurrency: 'PLN',
        status: 'RESERVED',
        assignedMemberId: actorMember.id,
      },
    });
    const placements = await Promise.all(
      [0, 1, 2].map((ordinal) =>
        db.telegramAdSalePlacement.create({
          data: {
            workspaceId,
            telegramAdSaleId: sale.id,
            telegramChannelId: channel.id,
            status: 'RESERVED',
            scheduledAt: new Date(bookedAt.getTime() + ordinal * 3_600_000),
            timezone: 'UTC',
            pricingMode: 'MANUAL',
            expectedViews: 100,
            agreedPrice: 100,
            recommendedPrice: 100,
            minimumPrice: 70,
            currency: 'PLN',
          },
        }),
      ),
    );
    const remote = jest.fn(() => {
      throw new Error('Price fixture must not schedule Telegram');
    });
    const authorization = (client: PrismaClient) =>
      new WorkspaceAuthorizationService(
        client as PrismaService,
        new RequestContextService(),
        { headers: { 'x-workspace-id': workspaceId } } as unknown as Request,
      );
    const admission = (client = db) =>
      new TelegramAdSalesPriceBatchAdmissionService(
        client as PrismaService,
        authorization(client),
      );
    const makeRequest = (
      prices = [150, 160, 170],
    ): TelegramAdSalePriceBatchRequest => ({
      clientCommandId: randomUUID(),
      expectedSaleUpdatedAt: sale.updatedAt.toISOString(),
      placements: prices.map((agreedPrice, i) => ({
        placementId: placements[i].id,
        expectedUpdatedAt: placements[i].updatedAt.toISOString(),
        agreedPrice,
      })),
    });
    const admit = (payload = makeRequest(), client = db) =>
      admission(client).admit(actorId, sale.id, payload);
    const read = (payload: TelegramAdSalePriceBatchRequest, client = db) =>
      admission(client).get(actorId, sale.id, payload.clientCommandId);
    const readPlacement = (index: number) =>
      db.telegramAdSalePlacement.findUniqueOrThrow({
        where: { id: placements[index].id },
      });
    const readSale = () =>
      db.telegramAdSale.findUniqueOrThrow({ where: { id: sale.id } });
    const stageRows = (operationId: string) =>
      db.telegramAdSalePriceBatchStage.findMany({
        where: { operationId },
        orderBy: { ordinal: 'asc' },
      });
    const claim = (client = db) => claimPriceBatchStage(client, 'qa-worker');
    function operations(
      client: PrismaClient,
      loseAck = false,
    ): Parameters<typeof updatePlacement>[0] {
      return {
        prisma: client as PrismaService,
        workspace: () => Promise.resolve(workspaceId),
        ensurePlacementBelongsToSale: (workspaceId, saleId, placementId) =>
          client.telegramAdSalePlacement.findFirstOrThrow({
            where: { workspaceId, telegramAdSaleId: saleId, id: placementId },
            include: {
              managedPost: { select: { status: true, scheduledAt: true, scheduleMode: true, sourceType: true, sourceId: true, updatedAt: true } },
            },
          }),
        mapPlacement: (row: unknown) => row,
        assertPlacementTransition: () => undefined,
        invalidateAvailabilityCache: () => {
          if (loseAck)
            throw new Error('Synthetic acknowledgement lost after commit');
        },
        notifyAdDeletionDueWorkChanged: () => undefined,
        notificationProjector: undefined,
        telegramManagedPostPublicationService: {
          scheduleManagedPost: remote,
        } as never,
      };
    }
    const worker = (
      client = db,
      loseAck = false,
      failAfterCheckpoint = false,
      cache?: ResponseCacheService,
    ) => {
      const access = new TelegramAdSalesHttpAuthorizationService(
        client as PrismaService,
        authorization(client),
      );
      const sales = {
        updatePlacement: async (...args: PlacementEditArguments) => {
          if (failAfterCheckpoint && args[4]) {
            const checkpoint = args[4];
            args[4] = {
              ...checkpoint,
              afterWrite: async (tx, row) => {
                await checkpoint.afterWrite(tx, row);
                throw new Error('Synthetic rollback after receipt checkpoint');
              },
            };
          }
          const result: unknown = await updatePlacement(
            operations(client, loseAck),
            ...args,
          );
          return result;
        },
      };
      const moduleRef = {
        registerRequestByContextId: jest.fn(),
        resolve: (token: unknown) =>
          Promise.resolve(token === TelegramAdSalesService ? sales : access),
      } as unknown as ModuleRef;
      return new TelegramAdSalesPriceBatchWorker(
        client as PrismaService,
        moduleRef,
        cache,
      );
    };
    const fund = async (placement: TelegramAdSalePlacement, amount: number) => {
      const account = await db.account.create({
        data: { workspaceId, name: 'QA wallet', currency: 'PLN' },
      });
      await db.telegramAdSalePayment.create({
        data: {
          workspaceId,
          telegramAdSaleId: sale.id,
          accountId: account.id,
          amount,
          currency: 'PLN',
          amountInPrimaryCurrency: amount,
          exchangeRateToPrimary: 1,
          paidAt: bookedAt,
          allocations: {
            create: {
              workspaceId,
              telegramAdSalePlacementId: placement.id,
              amount,
              currency: 'PLN',
              amountInPrimaryCurrency: amount,
            },
          },
        },
      });
    };
    return {
      workspaceId,
      actorId,
      otherId,
      actorMember,
      otherMember,
      channel,
      sale,
      placements,
      remote,
      admission,
      makeRequest,
      admit,
      read,
      readPlacement,
      readSale,
      stageRows,
      claim,
      worker,
      operations,
      fund,
    };
  }

  async function withFixture(
    run: (fixture: Awaited<ReturnType<typeof createFixture>>) => Promise<void>,
  ) {
    const workspace = await db.workspace.create({
      data: { name: 'Price batch QA', primaryCurrency: 'PLN' },
    });
    const users = await db.user.createManyAndReturn({
      data: ['Actor', 'Other'].map((name) => ({
        name,
        email: `${randomUUID()}@example.invalid`,
        passwordHash: 'fixture',
      })),
    });
    try {
      await run(await createFixture(workspace.id, users[0].id, users[1].id));
    } finally {
      await db.telegramAdSalePayment.deleteMany({
        where: { workspaceId: workspace.id },
      });
      await db.workspace.delete({ where: { id: workspace.id } });
      await db.user.deleteMany({
        where: { id: { in: users.map(({ id }) => id) } },
      });
    }
  }

  it('is default-off, admits exact HTTP 202 and returns scoped read-only receipts', async () => {
    await withFixture(async (f) => {
      const flag = process.env.AD_SALES_PLACEMENT_PRICE_BATCH_ENABLED;
      const runtime = process.env.TELEGRAM_BOT_RUNTIME_ENVIRONMENT;
      const wake = jest.fn();
      let app: INestApplication | undefined;
      try {
        delete process.env.AD_SALES_PLACEMENT_PRICE_BATCH_ENABLED;
        delete process.env.TELEGRAM_BOT_RUNTIME_ENVIRONMENT;
        const module = await Test.createTestingModule({
          controllers: [TelegramAdSalesPriceBatchController],
          providers: [
            {
              provide: TelegramAdSalesPriceBatchAdmissionService,
              useValue: f.admission(),
            },
            { provide: TelegramAdSalesPriceBatchWorker, useValue: { wake } },
          ],
        })
          .overrideGuard(JwtAuthGuard)
          .useValue({
            canActivate: (context: ExecutionContext) => {
              context
                .switchToHttp()
                .getRequest<{ user: { sub: string } }>().user = {
                sub: f.actorId,
              };
              return true;
            },
          })
          .compile();
        app = module.createNestApplication();
        app.useGlobalPipes(
          new ValidationPipe({
            transform: true,
            whitelist: true,
            forbidNonWhitelisted: true,
          }),
        );
        await app.init();
        const server = app.getHttpServer() as Server;
        const path = `/telegram-ad-sales/${f.sale.id}/price-batch-operations`;
        const input = f.makeRequest();
        await request(server).post(path).send(input).expect(503);
        expect(wake).not.toHaveBeenCalled();
        expect(await db.telegramAdSalePriceBatchOperation.count()).toBe(0);
        process.env.AD_SALES_PLACEMENT_PRICE_BATCH_ENABLED = 'true';
        await request(server)
          .post(path)
          .send({ ...input, placements: [input.placements[0]] })
          .expect(400);
        const accepted = await request(server)
          .post(path)
          .send(input)
          .expect(202);
        expect(accepted.body).toMatchObject({
          status: 'PENDING',
          total: 3,
          completed: 0,
          canCancel: true,
        });
        await request(server)
          .get(`${path}/${input.clientCommandId}`)
          .expect(200, accepted.body as object);
        expect(wake).toHaveBeenCalledTimes(1);
        expect(await f.readPlacement(0)).toEqual(f.placements[0]);
        expect(f.remote).not.toHaveBeenCalled();
      } finally {
        await app?.close();
        if (flag === undefined)
          delete process.env.AD_SALES_PLACEMENT_PRICE_BATCH_ENABLED;
        else process.env.AD_SALES_PLACEMENT_PRICE_BATCH_ENABLED = flag;
        if (runtime === undefined)
          delete process.env.TELEGRAM_BOT_RUNTIME_ENVIRONMENT;
        else process.env.TELEGRAM_BOT_RUNTIME_ENVIRONMENT = runtime;
      }
    });
  });

  it('deduplicates concurrent same UUID and binds the exact payload, actor and sale', async () => {
    await withFixture(async (f) => {
      const input = f.makeRequest();
      const [a, b] = await Promise.all([
        f.admit(input),
        f.admit(input, second),
      ]);
      expect(a).toEqual(b);
      expect(await db.telegramAdSalePriceBatchOperation.count()).toBe(1);
      expect((await f.stageRows(a.id)).map(({ ordinal }) => ordinal)).toEqual([
        0, 1, 2,
      ]);
      await expect(
        f.admit({
          ...input,
          placements: input.placements.map((item, i) =>
            i === 1 ? { ...item, agreedPrice: 200 } : item,
          ),
        }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        f.admission(second).get(f.otherId, f.sale.id, input.clientCommandId),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        f
          .admission(second)
          .get(f.actorId, 'different-sale', input.clientCommandId),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        f.admission(second).admit(f.actorId, 'different-sale', input),
      ).rejects.toMatchObject({ status: 409 });
      expect(f.remote).not.toHaveBeenCalled();
    });
  });

  it('orders claims, commits price plus receipt and sale revision, then cancels only pending stages', async () => {
    await withFixture(async (f) => {
      const input = f.makeRequest();
      const operation = await f.admit(input);
      const owned = (await f.claim())!;
      expect(owned.ordinal).toBe(0);
      expect(await f.claim(second)).toBeNull();
      expect(await findNextPriceBatchWakeAt(second)).toBeInstanceOf(Date);
      // The invalidation callback loses the response after the actual transaction commits.
      const cache = new ResponseCacheService();
      const dashboardKey = `api:${f.otherId}:${owned.workspaceId}:GET:/dashboard/summary`;
      const otherWorkspace = `api:${f.otherId}:other-workspace:GET:/dashboard/summary`;
      await cache.getOrSet(dashboardKey, 30_000, () => Promise.resolve('old'));
      await cache.getOrSet(otherWorkspace, 30_000, () =>
        Promise.resolve('old'),
      );
      await f.worker(db, true, false, cache).runClaim(owned);
      expect(
        await cache.getOrSet(dashboardKey, 30_000, () =>
          Promise.resolve('fresh'),
        ),
      ).toBe('fresh');
      expect(
        await cache.getOrSet(otherWorkspace, 30_000, () =>
          Promise.resolve('fresh'),
        ),
      ).toBe('old');
      const stage = (await f.stageRows(operation.id))[0];
      const placement = await f.readPlacement(0);
      const sale = await f.readSale();
      expect(placement.agreedPrice.toString()).toBe('150');
      expect(stage).toMatchObject({
        phase: 'SUCCESS',
        owner: null,
        dueAt: null,
        resultUpdatedAt: placement.updatedAt,
      });
      expect(sale.updatedAt.getTime()).toBeGreaterThan(
        f.sale.updatedAt.getTime(),
      );
      expect(await f.read(input, second)).toMatchObject({
        completed: 1,
        currentSaleUpdatedAt: sale.updatedAt.toISOString(),
      });
      const next = (await f.claim(second))!;
      expect(next.ordinal).toBe(1);
      expect(next.currentSaleUpdatedAt).toEqual(sale.updatedAt);
      await f.admission().cancel(f.actorId, f.sale.id, input.clientCommandId);
      await f.worker(second).runClaim(next);
      expect(
        (await f.stageRows(operation.id)).map(({ phase }) => phase),
      ).toEqual(['SUCCESS', 'CANCELLED', 'CANCELLED']);
      expect((await f.readPlacement(1)).agreedPrice.toString()).toBe('100');
      expect(await findNextPriceBatchWakeAt(db)).toBeNull();
      expect(await f.read(input)).toMatchObject({
        status: 'PARTIAL',
        canCancel: false,
        completed: 3,
      });
      expect(f.remote).not.toHaveBeenCalled();
    });
  });

  it('rolls back the local price and receipt together, then retries only a live replacement claim', async () => {
    await withFixture(async (f) => {
      const input = f.makeRequest();
      const operation = await f.admit(input);
      const failed = (await f.claim())!;
      await f.worker(db, false, true).runClaim(failed);
      expect(await f.readPlacement(0)).toEqual(f.placements[0]);
      expect((await f.readSale()).updatedAt).toEqual(f.sale.updatedAt);
      expect((await f.stageRows(operation.id))[0]).toMatchObject({
        phase: 'PENDING',
        owner: null,
        attempts: 1,
        resultUpdatedAt: null,
      });
      expect(await f.claim(second)).toBeNull();
      await db.telegramAdSalePriceBatchStage.update({
        where: { id: failed.stageId },
        data: { dueAt: new Date(0) },
      });
      const current = (await f.claim(second))!;
      expect(current.ordinal).toBe(0);
      expect(current.owner).not.toBe(failed.owner);
      await f.worker().runClaim(failed);
      expect(await f.readPlacement(0)).toEqual(f.placements[0]);
      await f.worker(second).runClaim(current);
      expect((await f.readPlacement(0)).agreedPrice.toString()).toBe('150');
      expect((await f.stageRows(operation.id))[0]).toMatchObject({
        phase: 'SUCCESS',
        attempts: 2,
      });
      expect(f.remote).not.toHaveBeenCalled();
    });
  });

  it('honors the canonical allocated-payment guard and preserves independent successful stages', async () => {
    await withFixture(async (f) => {
      await f.fund(f.placements[1], 80);
      const input = f.makeRequest([150, 50, 175]);
      const operation = await f.admit(input);
      for (let ordinal = 0; ordinal < 3; ordinal++) {
        const owned = (await f.claim())!;
        expect(owned.ordinal).toBe(ordinal);
        await f.worker().runClaim(owned);
      }
      const rows = await f.stageRows(operation.id);
      expect(rows.map(({ phase }) => phase)).toEqual([
        'SUCCESS',
        'FAILED',
        'SUCCESS',
      ]);
      expect(rows[1].errorCode).toBe('PRICE_BATCH_FINANCIAL_CONSTRAINT');
      const prices = await Promise.all(
        [0, 1, 2].map(async (i) =>
          (await f.readPlacement(i)).agreedPrice.toString(),
        ),
      );
      expect(prices).toEqual(['150', '100', '175']);
      expect(await f.read(input)).toMatchObject({
        status: 'PARTIAL',
        completed: 3,
        canCancel: false,
      });
      expect(f.remote).not.toHaveBeenCalled();
    });
  });

  it('rejects same-millisecond placement and sale business drift without relabeling it a successful edit', async () => {
    await withFixture(async (f) => {
      const operation = await f.admit();
      await second.telegramAdSalePlacement.update({
        where: { id: f.placements[0].id },
        data: {
          timezone: 'Europe/Warsaw',
          updatedAt: f.placements[0].updatedAt,
        },
      });
      await f.worker().runClaim((await f.claim())!);
      expect((await f.stageRows(operation.id))[0]).toMatchObject({
        phase: 'FAILED',
        errorCode: 'PRICE_BATCH_TARGET_CHANGED',
      });
      await second.telegramAdSale.update({
        where: { id: f.sale.id },
        data: {
          title: 'Changed at same millisecond',
          updatedAt: f.sale.updatedAt,
        },
      });
      await f.worker(second).runClaim((await f.claim(second))!);
      expect((await f.stageRows(operation.id))[1]).toMatchObject({
        phase: 'FAILED',
        errorCode: 'PRICE_BATCH_TARGET_CHANGED',
      });
      expect((await f.readPlacement(0)).agreedPrice.toString()).toBe('100');
      expect((await f.readPlacement(1)).agreedPrice.toString()).toBe('100');
      expect(f.remote).not.toHaveBeenCalled();
    });
  });

  it('rechecks editOwn on each effect and rejects active placement draft operations', async () => {
    await withFixture(async (f) => {
      const input = f.makeRequest();
      const role = await db.workspaceRoleDefinition.create({
        data: {
          workspaceId: f.workspaceId,
          name: 'Own edits only',
          mode: 'ALLOWLIST',
          permissions: {
            create: [
              { permissionKey: 'adSales.sales.view', effect: 'ALLOW' },
              { permissionKey: 'adSales.sales.editOwn', effect: 'ALLOW' },
            ],
          },
        },
      });
      await db.workspaceMember.update({
        where: { id: f.actorMember.id },
        data: { role: 'member' },
      });
      await db.workspaceMember.update({
        where: { id: f.actorMember.id },
        data: { roleDefinitionId: role.id },
      });
      const active =
        await db.telegramAdSalePlacementDraftScheduleOperation.create({
          data: {
            workspaceId: f.workspaceId,
            actorUserId: f.actorId,
            clientCommandId: randomUUID(),
            requestHash: 'a'.repeat(64),
            telegramAdSaleId: f.sale.id,
            telegramAdSalePlacementId: f.placements[0].id,
            telegramChannelId: f.channel.id,
            bookedAt,
            expectedUpdatedAt: f.placements[0].updatedAt,
            timezone: 'UTC',
            isPermanentSnapshot: false,
            draft: { title: 'Pending fixture' },
            dueAt: new Date(0),
          },
        });
      await expect(f.admit(input)).rejects.toMatchObject({ status: 409 });
      await expect(
        updatePlacement(
          f.operations(db),
          f.actorId,
          f.sale.id,
          f.placements[0].id,
          {
            agreedPrice: 180,
            expectedUpdatedAt: f.placements[0].updatedAt.toISOString(),
          },
        ),
      ).rejects.toMatchObject({ status: 409 });
      await db.telegramAdSalePlacementDraftScheduleOperation.delete({
        where: { id: active.id },
      });
      const op = await f.admit(input);
      await f.worker().runClaim((await f.claim())!);
      await second.workspaceRolePermission.deleteMany({
        where: { roleId: role.id, permissionKey: 'adSales.sales.editOwn' },
      });
      await f.worker(second).runClaim((await f.claim(second))!);
      expect((await f.stageRows(op.id)).map(({ phase }) => phase)).toEqual([
        'SUCCESS',
        'FAILED',
        'PENDING',
      ]);
      expect((await f.stageRows(op.id))[1].errorCode).toBe(
        'PRICE_BATCH_SCOPE_CHANGED',
      );
      expect((await f.readPlacement(1)).agreedPrice.toString()).toBe('100');
      expect(f.remote).not.toHaveBeenCalled();
    });
  });

  it('drains an expired third attempt, never grants a fourth, then moves to the following ordinal', async () => {
    await withFixture(async (f) => {
      const operation = await f.admit();
      let previousOwner = '';
      for (let attempt = 1; attempt <= 3; attempt++) {
        const owned = (await f.claim(attempt % 2 ? db : second))!;
        expect(owned.ordinal).toBe(0);
        expect(owned.attempts).toBe(attempt);
        expect(owned.owner).not.toBe(previousOwner);
        previousOwner = owned.owner;
        if (attempt === 1) {
          expect(
            await db.$transaction((tx) =>
              failPriceBatchClaim(tx, owned, 'SAFE_RETRY', true),
            ),
          ).toBe(true);
        }
        await db.telegramAdSalePriceBatchStage.update({
          where: { id: owned.stageId },
          data: { dueAt: new Date(0) },
        });
      }
      expect(await f.claim()).toBeNull();
      expect((await f.stageRows(operation.id))[0]).toMatchObject({
        phase: 'FAILED',
        attempts: 3,
        owner: null,
        dueAt: null,
      });
      expect((await f.claim(second))?.ordinal).toBe(1);
      expect(await f.readPlacement(0)).toEqual(f.placements[0]);
      expect(f.remote).not.toHaveBeenCalled();
    });
  });
});
