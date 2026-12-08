import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  type ExecutionContext,
  type INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import request from 'supertest';
import type { PrismaService } from '../../../prisma/prisma.service';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { RequestContextService } from '../../../common/request-context/request-context.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { TelegramAdSalesCheckoutService } from './telegram-ad-sales-checkout.service';
import { TelegramAdSalesCheckoutOperationsController } from './telegram-ad-sales-checkout-operations.controller';
import { TelegramAdSalesCheckoutOperationsService } from './telegram-ad-sales-checkout-operations.service';
import { TelegramAdSalesCheckoutWorker } from './telegram-ad-sales-checkout-worker.service';
import { TelegramAdSalesHttpAuthorizationService } from './telegram-ad-sales-http-authorization.service';
import {
  includeSaleRelations,
  mapPayment,
  mapPlacement,
} from './telegram-ad-sales-sale-projections';
import {
  createPayment,
  updatePayment,
  voidPayment,
} from './telegram-ad-sales-payments';
import { TelegramAdSalePaymentDeletionService } from './telegram-ad-sale-payment-deletion.service';
import { updatePlacement } from './telegram-ad-sales-placement-editing';
import { updatePaymentNotes } from './telegram-ad-sale-payment-write';

const connectionString = process.env.AD_SALES_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

function rendezvous(total = 2) {
  let arrived = 0;
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  return async () => {
    arrived += 1;
    if (arrived === total) release();
    await ready;
  };
}

/** Both operations observe the same payment version before their writes begin.
 * Prisma query extension remains confined to this integration fixture. */
function withPaymentReadBarrier(
  client: PrismaClient,
  gate: () => Promise<void>,
) {
  return client.$extends({
    query: {
      telegramAdSalePayment: {
        async findFirst({ args, query }) {
          const result = await query(args);
          await gate();
          return result;
        },
      },
    },
  }) as unknown as PrismaClient;
}

function assertSingleCommit(results: PromiseSettledResult<unknown>[]) {
  expect(
    results.filter((result) => result.status === 'fulfilled'),
  ).toHaveLength(1);
  const rejected = results.find((result) => result.status === 'rejected');
  if (rejected?.status !== 'rejected')
    throw new Error('Expected competing write rejection');
  expect(rejected.reason).toBeInstanceOf(ConflictException);
}

integration('Ad sale payment concurrency in PostgreSQL', () => {
  let db: PrismaClient;
  let second: PrismaClient;

  beforeAll(() => {
    const url = new URL(connectionString!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !/^\/ad_sales_qa_[a-zA-Z0-9_]+$/.test(url.pathname)
    ) {
      throw new Error(
        'Payment integration requires an explicitly named localhost ad_sales_qa_* scratch database',
      );
    }
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
    second = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  });

  afterAll(async () => {
    await Promise.all([db?.$disconnect(), second?.$disconnect()]);
  });

  it('recovers the committed checkout binding and one payment after losing the sale response', async () => {
    const marker = randomUUID();
    const workspace = await db.workspace.create({
      data: { name: 'Isolated checkout binding QA', primaryCurrency: 'PLN' },
    });
    const actors = await Promise.all(
      ['owner', 'other'].map(async (role) => {
        const user = await db.user.create({
          data: {
            email: `${role}-checkout-${marker}@example.invalid`,
            passwordHash: 'unusable-test-fixture',
            name: 'Synthetic checkout actor',
          },
        });
        await db.workspaceMember.create({
          data: { workspaceId: workspace.id, userId: user.id, role: 'admin' },
        });
        return user.id;
      }),
    );
    let app: INestApplication | undefined;
    try {
      const channel = await db.telegramChannel.create({
        data: { workspaceId: workspace.id, title: 'Synthetic checkout target' },
      });
      const account = await db.account.create({
        data: {
          workspaceId: workspace.id,
          name: 'Checkout cash fixture',
          currency: 'PLN',
        },
      });
      await db.transactionCategory.create({
        data: {
          workspaceId: workspace.id,
          key: 'channel_advertising_revenue',
          name: 'Advertising revenue fixture',
          type: 'income',
        },
      });
      const checkout = {
        advertiserName: 'Synthetic checkout client',
        origin: 'DIRECT' as const,
        settlementCurrency: 'PLN',
        payment: {
          amount: 240,
          currency: 'PLN',
          accountId: account.id,
          paidAt: '2026-12-01T10:00:00.000Z',
          idempotencyKey: marker,
        },
        placements: [
          '2030-07-14T16:30:00.000Z',
          '2030-07-14T18:30:00+02:00',
        ].map((scheduledAt, index) => ({
          telegramChannelId: channel.id,
          scheduledAt,
          timezone: 'Europe/Warsaw',
          pricingMode: 'MANUAL' as const,
          agreedPrice: 120,
          currency: 'PLN',
          managedPostDraft: {
            title: `Synthetic creative ${index + 1}`,
            text: 'Checkout retry fixture',
            buttonRows: [],
          },
        })),
      };
      const draftCalls = jest.fn();
      const scheduleSale = jest.fn(
        (
          _actor: string,
          _saleId: string,
          payload: { placements: { placementId: string }[] },
        ) =>
          Promise.resolve({
            results: payload.placements.map(({ placementId }) => ({
              placementId,
              success: true,
            })),
          }),
      );
      const host = (client: PrismaClient, loseResponse = false) => {
        const workspaceService = new WorkspaceService(
          client as never,
          new RequestContextService(),
          { headers: { 'x-workspace-id': workspace.id } } as never,
        );
        return new TelegramAdSalesCheckoutService(
          client as never,
          workspaceService,
          { getRate: () => Promise.resolve(1) } as never,
          { ensureSystemCategories: () => Promise.resolve() } as never,
          { info: jest.fn() } as never,
          { clearByPrefix: jest.fn() } as never,
          {
            getSale: async (_actor: string, saleId: string) => {
              if (loseResponse)
                throw new Error('Synthetic loss after sale commit');
              const saved = await client.telegramAdSale.findFirstOrThrow({
                where: { id: saleId, workspaceId: workspace.id },
                include: { placements: true, payments: true },
              });
              return {
                ...saved,
                payments: saved.payments.map((entry) => ({
                  ...entry,
                  amount: entry.amount.toNumber(),
                  paidAt: entry.paidAt.toISOString(),
                })),
                placements: [...saved.placements].reverse().map((entry) => ({
                  ...entry,
                  agreedPrice: entry.agreedPrice.toNumber(),
                  scheduledAt: entry.scheduledAt.toISOString(),
                })),
              };
            },
            createManagedPostFromPlacement: draftCalls,
            scheduleSale,
            recalculateAdvertiserStats: jest.fn(),
          } as never,
        );
      };

      await expect(
        host(db, true).createWorkflow(actors[0], checkout),
      ).rejects.toThrow('Synthetic loss after sale commit');
      expect(draftCalls).not.toHaveBeenCalled();
      const saved = await db.telegramAdSale.findFirstOrThrow({
        where: { workspaceId: workspace.id },
        include: { payments: { include: { allocations: true } } },
      });
      expect(saved.payments).toHaveLength(1);
      const { placementIds: expectedOrder } =
        await db.telegramAdSaleCheckoutWorkflowBinding.findFirstOrThrow({
          where: { workspaceId: workspace.id, telegramAdSaleId: saved.id },
          select: { placementIds: true },
        });
      expect(expectedOrder).toHaveLength(2);
      expect(new Set(expectedOrder)).toEqual(
        new Set(
          saved.payments[0].allocations.map(
            ({ telegramAdSalePlacementId }) => telegramAdSalePlacementId,
          ),
        ),
      );
      const resumed = host(second);
      await expect(
        resumed.createWorkflow(actors[1], checkout),
      ).rejects.toBeInstanceOf(ConflictException);
      const altered = {
        ...checkout,
        placements: checkout.placements.map((placement) => ({
          ...placement,
          managedPostDraft: {
            ...placement.managedPostDraft,
            text: 'Changed after acceptance',
          },
        })),
      };
      await expect(
        resumed.createWorkflow(actors[0], altered),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(draftCalls).not.toHaveBeenCalled();
      const equivalent = {
        ...checkout,
        payment: { ...checkout.payment, paidAt: '2026-12-01T11:00:00+01:00' },
        placements: checkout.placements.map((placement) => ({
          ...placement,
          scheduledAt: '2030-07-14T16:30:00Z',
        })),
      };
      await expect(
        resumed.createWorkflow(actors[0], equivalent),
      ).resolves.toMatchObject({
        sale: { id: saved.id },
        summary: { total: 5, successful: 5, failed: 0 },
      });
      expect(draftCalls.mock.calls.map((call) => call[2])).toEqual(
        expectedOrder,
      );
      expect(
        await db.telegramAdSalePayment.count({
          where: { workspaceId: workspace.id },
        }),
      ).toBe(1);
      expect(
        await db.transaction.count({ where: { workspaceId: workspace.id } }),
      ).toBe(1);
      const ledger = await db.transaction.findFirstOrThrow({
        where: { workspaceId: workspace.id, accountId: account.id },
        select: { amount: true },
      });
      expect(ledger.amount.toNumber()).toBe(240);
      expect(
        saved.payments[0].allocations.map(({ amount }) => amount.toNumber()),
      ).toEqual([120, 120]);
      expect(scheduleSale).toHaveBeenCalledTimes(1);

      const commandId = randomUUID();
      const durable = {
        ...checkout,
        payment: { ...checkout.payment, idempotencyKey: randomUUID() },
        placements: checkout.placements.map((placement) => ({
          ...placement,
          scheduledAt: '2030-07-14T20:30:00+02:00',
        })),
      };
      // The old sale response would fail here. Durable acceptance can still
      // return the receipt without reloading the full sale or creating posts.
      const workspaceService = new WorkspaceService(
        db as never,
        new RequestContextService(),
        {
          headers: { 'x-workspace-id': workspace.id },
        } as never,
      );
      const wake = jest.fn();
      const testModule = await Test.createTestingModule({
        controllers: [TelegramAdSalesCheckoutOperationsController],
        providers: [
          { provide: TelegramAdSalesCheckoutService, useValue: host(db, true) },
          {
            provide: TelegramAdSalesCheckoutOperationsService,
            useValue: new TelegramAdSalesCheckoutOperationsService(
              db as never,
              workspaceService,
            ),
          },
          { provide: TelegramAdSalesCheckoutWorker, useValue: { wake } },
          {
            provide: TelegramAdSalesHttpAuthorizationService,
            useValue: {
              requireCreate: () => Promise.resolve(),
              requireCheckoutHistory: () =>
                Promise.resolve({ workspaceId: workspace.id }),
            },
          },
        ],
      })
        .overrideGuard(JwtAuthGuard)
        .useValue({
          canActivate(context: ExecutionContext) {
            const req = context.switchToHttp().getRequest<{
              headers: Record<string, string>;
              user?: { sub: string };
            }>();
            req.user = { sub: req.headers['x-test-actor'] ?? actors[0] };
            return actors.includes(req.user.sub);
          },
        })
        .compile();
      app = testModule.createNestApplication();
      app.useGlobalPipes(
        new ValidationPipe({
          transform: true,
          whitelist: true,
          forbidNonWhitelisted: true,
        }),
      );
      await app.init();
      const adapter = app.getHttpAdapter().getInstance() as Parameters<
        typeof request
      >[0];
      await request(adapter)
        .post('/telegram-ad-sales/checkout-operations')
        .send({
          clientCommandId: commandId,
          checkout: {
            ...durable,
            placements: durable.placements.map((placement) => ({
              ...placement,
              telegramPostId: randomUUID(),
            })),
          },
        })
        .expect(400);
      expect(wake).not.toHaveBeenCalled();
      expect(
        await db.telegramAdSalePayment.count({
          where: { workspaceId: workspace.id },
        }),
      ).toBe(1);
      const response = await request(adapter)
        .post('/telegram-ad-sales/checkout-operations')
        .send({ clientCommandId: commandId, checkout: durable })
        .expect(202)
        .expect('Cache-Control', 'private, no-store');
      const admitted = response.body as {
        id: string;
        saleId: string;
        status: string;
        financeSkipped: boolean;
      };
      expect(admitted).toMatchObject({
        status: 'PENDING',
        financeSkipped: false,
      });
      expect(wake).toHaveBeenCalledTimes(1);
      const secondAcceptance = await host(second).admitOperation(
        actors[0],
        commandId,
        durable,
      );
      expect(secondAcceptance).toMatchObject({
        id: admitted.id,
        saleId: admitted.saleId,
      });
      await request(adapter)
        .get(`/telegram-ad-sales/checkout-operations/${admitted.id}`)
        .set('x-test-actor', actors[1])
        .expect(404);
      await request(adapter)
        .get(`/telegram-ad-sales/checkout-operations/${admitted.id}`)
        .expect(200)
        .expect('Cache-Control', 'private, no-store');
      await expect(
        host(second).admitOperation(actors[1], commandId, durable),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(
        host(second).admitOperation(actors[0], randomUUID(), durable),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(
        host(second).createWorkflow(actors[0], durable),
      ).rejects.toThrow('This sale already has a durable checkout operation');
      const admittedRows =
        await db.telegramAdSaleCheckoutOperation.findUniqueOrThrow({
          where: {
            id: admitted.id,
            workspaceId: workspace.id,
            actorUserId: actors[0],
          },
          include: { stages: { orderBy: { ordinal: 'asc' } } },
        });
      const durableSale = await db.telegramAdSale.findUniqueOrThrow({
        where: { id: admitted.saleId },
        include: { payments: { include: { allocations: true } } },
      });
      expect(durableSale.payments).toHaveLength(1);
      expect(
        admittedRows.stages.map((stage) => stage.bookedAt.toISOString()),
      ).toEqual(['2030-07-14T18:30:00.000Z', '2030-07-14T18:30:00.000Z']);
      expect(
        new Set(
          admittedRows.stages.map((stage) => stage.telegramAdSalePlacementId),
        ),
      ).toEqual(
        new Set(
          durableSale.payments[0].allocations.map(
            (allocation) => allocation.telegramAdSalePlacementId,
          ),
        ),
      );
      expect(draftCalls).toHaveBeenCalledTimes(2);
      expect(scheduleSale).toHaveBeenCalledTimes(1);
    } finally {
      await app?.close();
      await db.telegramAdSalePayment.deleteMany({
        where: { workspaceId: workspace.id },
      });
      await db.transaction.deleteMany({ where: { workspaceId: workspace.id } });
      await db.workspace.deleteMany({ where: { id: workspace.id } });
      await db.user.deleteMany({ where: { id: { in: actors } } });
    }
  });

  it('admits one idempotent receipt and atomically resolves a competing note edit and reversal', async () => {
    const marker = randomUUID();
    const user = await db.user.create({
      data: {
        email: `ad-sales-qa-${marker}@example.invalid`,
        passwordHash: 'fixture',
        name: 'Synthetic QA',
      },
    });
    const workspace = await db.workspace.create({
      data: {
        name: `Ad sales QA ${marker}`,
        primaryCurrency: 'USD',
        timezone: 'Europe/Warsaw',
      },
    });
    const workspaceId = workspace.id;
    try {
      const account = await db.account.create({
        data: { workspaceId, name: 'QA cash', currency: 'PLN' },
      });
      const sale = await db.telegramAdSale.create({
        data: {
          workspaceId,
          advertiserName: 'Synthetic advertiser',
          settlementCurrency: 'PLN',
          status: 'CONFIRMED',
        },
      });
      const channel = await db.telegramChannel.create({
        data: { workspaceId, title: 'Synthetic test channel' },
      });
      const paidAt = new Date('2026-12-01T10:00:00Z');
      const placement = await db.telegramAdSalePlacement.create({
        data: {
          workspaceId,
          telegramAdSaleId: sale.id,
          telegramChannelId: channel.id,
          status: 'RESERVED',
          scheduledAt: new Date('2026-12-03T12:00:00Z'),
          timezone: 'Europe/Warsaw',
          pricingMode: 'MANUAL',
          expectedViews: 100,
          recommendedPrice: 100,
          minimumPrice: 100,
          agreedPrice: 100,
          currency: 'PLN',
        },
      });
      await db.transactionCategory.createMany({
        data: [
          {
            workspaceId,
            key: 'channel_advertising_revenue',
            name: 'Ad revenue',
            type: 'income',
          },
          {
            workspaceId,
            key: 'telegram_ad_sales_reversal',
            name: 'Ad reversal',
            type: 'expense',
          },
        ],
      });
      const creationGate = rendezvous();
      const operationSet = (
        client: PrismaClient,
        gate?: () => Promise<void>,
      ) => ({
        prisma: client as PrismaService,
        workspace: () => Promise.resolve(workspaceId),
        getSaleDetails: (workspaceId: string, saleId: string) =>
          client.telegramAdSale.findFirstOrThrow({
            where: { id: saleId, workspaceId },
            include: includeSaleRelations(undefined),
          }),
        mapPayment: (payment: Parameters<typeof mapPayment>[1]) =>
          mapPayment(undefined, payment),
        recalculateAdvertiserStats: () => Promise.resolve(undefined),
        resolveRateToPrimary: () =>
          Promise.resolve({
            primaryCurrency: 'USD',
            rate: 0.25,
          }),
        resolveSystemCategory: async (scope: string, key: string) => {
          await gate?.();
          return client.transactionCategory.findFirstOrThrow({
            where: { workspaceId: scope, key },
          });
        },
      });
      const dto = {
        accountId: account.id,
        amount: 100,
        currency: 'PLN',
        paidAt: paidAt.toISOString(),
        allocations: [{ placementId: placement.id, amount: 100 }],
        idempotencyKey: marker,
      };
      const created: unknown[] = await Promise.all([
        createPayment(operationSet(db, creationGate), user.id, sale.id, dto),
        createPayment(
          operationSet(second, creationGate),
          user.id,
          sale.id,
          dto,
        ),
      ]);
      const payment = await db.telegramAdSalePayment.findFirstOrThrow({
        where: { workspaceId, telegramAdSaleId: sale.id },
      });
      expect(created[0]).toHaveProperty('id', payment.id);
      expect(created[1]).toHaveProperty('id', payment.id);
      expect(
        await db.telegramAdSalePayment.count({ where: { workspaceId } }),
      ).toBe(1);
      expect(await db.transaction.count({ where: { workspaceId } })).toBe(1);
      expect(
        await db.telegramAdSalePaymentAllocation.count({
          where: { workspaceId },
        }),
      ).toBe(1);

      // A repeated key with changed intent must not pretend the original
      // payment recorded the second amount.
      await expect(
        createPayment(operationSet(db), user.id, sale.id, {
          ...dto,
          amount: 99,
          allocations: [{ placementId: placement.id, amount: 99 }],
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      // Stale UI version is rejected even after a first edit has fully committed.
      await updatePayment(operationSet(db), user.id, sale.id, payment.id, {
        notes: 'First edit',
        expectedUpdatedAt: payment.updatedAt.toISOString(),
      });
      await expect(
        updatePayment(operationSet(second), user.id, sale.id, payment.id, {
          amount: 90,
          allocations: [{ placementId: placement.id, amount: 90 }],
          expectedUpdatedAt: payment.updatedAt.toISOString(),
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      const edited = await db.telegramAdSalePayment.findUniqueOrThrow({
        where: { id: payment.id },
      });
      expect(edited.amount.equals(100)).toBe(true);
      expect(edited.notes).toBe('First edit');

      // Both mutations read the same active version before admitting a write.
      // The loser must roll back the entire change, including any made reversal.
      const editGate = rendezvous();
      const edit = async () => {
        await editGate();
        return second.$transaction((tx) =>
          updatePaymentNotes(tx, edited, 'Edited concurrently'),
        );
      };
      const raced = await Promise.allSettled([
        voidPayment(operationSet(db, editGate), user.id, sale.id, payment.id, {
          reason: 'QA refund',
        }),
        edit(),
      ]);
      expect(
        raced.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
      const rejected = raced.find((result) => result.status === 'rejected');
      if (rejected?.status !== 'rejected')
        throw new Error('Expected a rejected competing write');
      expect(rejected.reason).toBeInstanceOf(ConflictException);

      let saved = await db.telegramAdSalePayment.findUniqueOrThrow({
        where: { id: payment.id },
        include: {
          transaction: true,
          reversalTransaction: true,
          allocations: true,
        },
      });
      expect(saved.transaction?.date).toEqual(paidAt);
      expect(saved.transaction?.amount.equals(saved.amount)).toBe(true);
      expect(
        saved.transaction?.amountInPrimaryCurrency.equals(
          saved.amountInPrimaryCurrency,
        ),
      ).toBe(true);
      expect(saved.exchangeRateToPrimary.equals(new Prisma.Decimal(0.25))).toBe(
        true,
      );
      expect(saved.allocations).toHaveLength(1);
      if (saved.status === 'ACTIVE') {
        expect(saved.notes).toBe('Edited concurrently');
        expect(saved.transaction?.description).toBe(saved.notes);
        expect(await db.transaction.count({ where: { workspaceId } })).toBe(1);
        await voidPayment(operationSet(db), user.id, sale.id, payment.id, {
          reason: 'QA refund',
        });
      } else {
        expect(saved.reversalTransactionId).not.toBeNull();
        expect(await db.transaction.count({ where: { workspaceId } })).toBe(2);
      }
      await voidPayment(operationSet(second), user.id, sale.id, payment.id, {
        reason: 'QA refund replay',
      });
      saved = await db.telegramAdSalePayment.findUniqueOrThrow({
        where: { id: payment.id },
        include: {
          transaction: true,
          reversalTransaction: true,
          allocations: true,
        },
      });
      expect(saved.status).toBe('VOIDED');
      expect(saved.reversalTransaction?.amount.equals(saved.amount)).toBe(true);
      expect(saved.reversalTransaction?.accountId).toBe(account.id);
      expect(saved.reversalTransaction?.currency).toBe('PLN');
      expect(await db.transaction.count({ where: { workspaceId } })).toBe(2);

      const makeReceipt = (suffix: string) =>
        createPayment(operationSet(db), user.id, sale.id, {
          ...dto,
          idempotencyKey: `${marker}:${suffix}`,
        });
      const deletionService = (client: PrismaClient) =>
        new TelegramAdSalePaymentDeletionService(
          client as PrismaService,
          {
            resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
          } as never,
          {
            recalculateAdvertiserStats: () => Promise.resolve(undefined),
          } as never,
        );

      // Delete competes with a payment edit: no restored or orphaned cash and no
      // lost note. Both service reads are explicitly synchronized.
      const deleteReceipt = await makeReceipt('delete');
      const deleteGate = rendezvous();
      const deletion = await Promise.allSettled([
        deletionService(
          withPaymentReadBarrier(db, deleteGate),
        ).deleteActivePayment(user.id, sale.id, deleteReceipt.id, {
          expectedUpdatedAt: deleteReceipt.updatedAt,
        }),
        updatePayment(
          operationSet(withPaymentReadBarrier(second, deleteGate)),
          user.id,
          sale.id,
          deleteReceipt.id,
          {
            notes: 'Note competing with deletion',
            expectedUpdatedAt: deleteReceipt.updatedAt,
          },
        ),
      ]);
      assertSingleCommit(deletion);
      const afterDelete = await db.telegramAdSalePayment.findUnique({
        where: { id: deleteReceipt.id },
        include: { transaction: true },
      });
      if (afterDelete) {
        expect(afterDelete.notes).toBe('Note competing with deletion');
        expect(afterDelete.transaction?.description).toBe(afterDelete.notes);
        await deletionService(db).deleteActivePayment(
          user.id,
          sale.id,
          deleteReceipt.id,
        );
      }
      expect(
        await db.transaction.findUnique({
          where: { id: deleteReceipt.transactionId! },
        }),
      ).toBeNull();

      // Void races an allocation and amount update; the winning version alone
      // determines both linked cash and any reversal.
      const allocationReceipt = await makeReceipt('allocation');
      const allocationGate = rendezvous();
      const allocationRace = await Promise.allSettled([
        voidPayment(
          operationSet(withPaymentReadBarrier(db, allocationGate)),
          user.id,
          sale.id,
          allocationReceipt.id,
          {
            reason: 'Concurrent refund',
            expectedUpdatedAt: allocationReceipt.updatedAt,
          },
        ),
        updatePayment(
          operationSet(withPaymentReadBarrier(second, allocationGate)),
          user.id,
          sale.id,
          allocationReceipt.id,
          {
            amount: 60,
            allocations: [{ placementId: placement.id, amount: 60 }],
            expectedUpdatedAt: allocationReceipt.updatedAt,
          },
        ),
      ]);
      assertSingleCommit(allocationRace);
      const allocationSaved = await db.telegramAdSalePayment.findUniqueOrThrow({
        where: { id: allocationReceipt.id },
        include: {
          transaction: true,
          reversalTransaction: true,
          allocations: true,
        },
      });
      expect(
        allocationSaved.transaction?.amount.equals(allocationSaved.amount),
      ).toBe(true);
      expect(
        allocationSaved.allocations[0].amount.equals(allocationSaved.amount),
      ).toBe(true);
      if (allocationSaved.status === 'VOIDED') {
        expect(allocationSaved.amount.toNumber()).toBe(100);
        expect(
          allocationSaved.reversalTransaction?.amount.equals(
            allocationSaved.amount,
          ),
        ).toBe(true);
      } else {
        expect(allocationSaved.amount.toNumber()).toBe(60);
        expect(allocationSaved.reversalTransactionId).toBeNull();
        await voidPayment(
          operationSet(db),
          user.id,
          sale.id,
          allocationReceipt.id,
          { reason: 'QA cleanup' },
        );
      }

      // Schedule-only placement update and financial amount edit are admitted
      // concurrently. Neither may rewrite paidAt or unrelated placement price.
      const scheduledReceipt = await makeReceipt('schedule');
      const scheduleGate = rendezvous();
      const nextSchedule = new Date('2026-12-04T12:00:00Z');
      const placementOperations: Parameters<typeof updatePlacement>[0] = {
        prisma: second as PrismaService,
        workspace: () => Promise.resolve(workspaceId),
        ensurePlacementBelongsToSale: async (
          workspaceId,
          saleId,
          placementId,
        ) => {
          const current = await second.telegramAdSalePlacement.findFirstOrThrow(
            {
              where: { id: placementId, workspaceId, telegramAdSaleId: saleId },
              include: {
                managedPost: { select: { status: true, scheduledAt: true, scheduleMode: true, sourceType: true, sourceId: true, updatedAt: true } },
              },
            },
          );
          await scheduleGate();
          return current;
        },
        mapPlacement: (placement: unknown) =>
          mapPlacement(undefined, placement) as unknown,
        assertPlacementTransition: () => undefined,
        invalidateAvailabilityCache: () => undefined,
        notifyAdDeletionDueWorkChanged: () => undefined,
        notificationProjector: undefined,
        telegramManagedPostPublicationService: {} as never,
      };
      const scheduleRace = await Promise.allSettled([
        updatePayment(
          operationSet(withPaymentReadBarrier(db, scheduleGate)),
          user.id,
          sale.id,
          scheduledReceipt.id,
          {
            amount: 80,
            allocations: [{ placementId: placement.id, amount: 80 }],
            expectedUpdatedAt: scheduledReceipt.updatedAt,
          },
        ),
        updatePlacement(placementOperations, user.id, sale.id, placement.id, {
          scheduledAt: nextSchedule.toISOString(),
          agreedPrice: 100,
          currency: 'PLN',
          expectedUpdatedAt: placement.updatedAt.toISOString(),
        }),
      ]);
      expect(scheduleRace[1].status).toBe('fulfilled');
      if (scheduleRace[0].status === 'rejected') {
        expect(scheduleRace[0].reason).toBeInstanceOf(ConflictException);
        await updatePayment(
          operationSet(db),
          user.id,
          sale.id,
          scheduledReceipt.id,
          {
            amount: 80,
            allocations: [{ placementId: placement.id, amount: 80 }],
            expectedUpdatedAt: scheduledReceipt.updatedAt,
          },
        );
      }
      const scheduledPayment = await db.telegramAdSalePayment.findUniqueOrThrow(
        {
          where: { id: scheduledReceipt.id },
          include: { transaction: true, allocations: true },
        },
      );
      const scheduledPlacement =
        await db.telegramAdSalePlacement.findUniqueOrThrow({
          where: { id: placement.id },
        });
      expect(scheduledPayment.amount.toNumber()).toBe(80);
      expect(scheduledPayment.allocations[0].amount.toNumber()).toBe(80);
      expect(scheduledPayment.transaction?.amount.toNumber()).toBe(80);
      expect(scheduledPayment.paidAt).toEqual(paidAt);
      expect(scheduledPayment.transaction?.date).toEqual(paidAt);
      expect(scheduledPlacement.scheduledAt).toEqual(nextSchedule);
      expect(scheduledPlacement.agreedPrice.toNumber()).toBe(100);
      // Two ordinary edits read the same version before either writes. Only
      // one may commit; the old draft cannot overwrite the other writer.
      const localEditGate = rendezvous();
      const localOperations = (
        client: PrismaClient,
      ): Parameters<typeof updatePlacement>[0] => ({
        ...placementOperations,
        prisma: client as PrismaService,
        ensurePlacementBelongsToSale: async (
          scopeId,
          currentSaleId,
          placementId,
        ) => {
          const current = await client.telegramAdSalePlacement.findFirstOrThrow(
            {
              where: {
                id: placementId,
                workspaceId: scopeId,
                telegramAdSaleId: currentSaleId,
              },
              include: {
                managedPost: { select: { status: true, scheduledAt: true, scheduleMode: true, sourceType: true, sourceId: true, updatedAt: true } },
              },
            },
          );
          await localEditGate();
          return current;
        },
      });
      const beforeVersion = scheduledPlacement.updatedAt.toISOString();
      const localEdits = await Promise.allSettled([
        updatePlacement(localOperations(db), user.id, sale.id, placement.id, {
          timezone: 'Europe/Warsaw',
          manualPriceReason: 'fixture edit A',
          expectedUpdatedAt: beforeVersion,
        }),
        updatePlacement(
          localOperations(second),
          user.id,
          sale.id,
          placement.id,
          {
            timezone: 'Europe/Kyiv',
            manualPriceReason: 'fixture edit B',
            expectedUpdatedAt: beforeVersion,
          },
        ),
      ]);
      expect(
        localEdits.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
      const loser = localEdits.find((result) => result.status === 'rejected');
      expect(
        loser &&
          loser.status === 'rejected' &&
          loser.reason instanceof ConflictException,
      ).toBe(true);
      const winner = await db.telegramAdSalePlacement.findUniqueOrThrow({
        where: { id: placement.id },
      });
      expect(winner.updatedAt.getTime()).toBeGreaterThan(
        scheduledPlacement.updatedAt.getTime(),
      );
      expect(winner.timezone).toBe(
        localEdits[0].status === 'fulfilled' ? 'Europe/Warsaw' : 'Europe/Kyiv',
      );
      expect(winner.manualPriceReason).toBe(
        localEdits[0].status === 'fulfilled'
          ? 'fixture edit A'
          : 'fixture edit B',
      );
      expect(winner.agreedPrice.toNumber()).toBe(100);
      const readThen = (
        change: () => Promise<unknown>,
      ): Parameters<typeof updatePlacement>[0] => ({
        ...placementOperations,
        prisma: db as PrismaService,
        ensurePlacementBelongsToSale: async (
          scopeId,
          currentSaleId,
          placementId,
        ) => {
          const captured = await db.telegramAdSalePlacement.findFirstOrThrow({
            where: {
              id: placementId,
              workspaceId: scopeId,
              telegramAdSaleId: currentSaleId,
            },
            include: {
              managedPost: { select: { status: true, scheduledAt: true, scheduleMode: true, sourceType: true, sourceId: true, updatedAt: true } },
            },
          });
          await change();
          return captured;
        },
      });
      // Another writer can project publication without a distinct timestamp.
      // The old edit must not change the newly published placement.
      await expect(
        updatePlacement(
          readThen(() =>
            second.telegramAdSalePlacement.update({
              where: { id: placement.id },
              data: {
                status: 'PUBLISHED',
                publishedAt: nextSchedule,
                updatedAt: winner.updatedAt,
              },
            }),
          ),
          user.id,
          sale.id,
          placement.id,
          {
            timezone: 'UTC',
            expectedUpdatedAt: winner.updatedAt.toISOString(),
          },
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(
        await db.telegramAdSalePlacement.findUniqueOrThrow({
          where: { id: placement.id },
        }),
      ).toMatchObject({
        status: 'PUBLISHED',
        publishedAt: nextSchedule,
        timezone: winner.timezone,
      });

      const reserveAgain = await db.telegramAdSalePlacement.update({
        where: { id: placement.id },
        data: { status: 'RESERVED', publishedAt: null },
      });
      // A combined MISSED + metadata edit is not the status-only idempotent
      // exemption even without a client version.
      await expect(
        updatePlacement(
          readThen(() =>
            second.telegramAdSalePlacement.update({
              where: { id: placement.id },
              data: {
                timezone: 'Europe/London',
                updatedAt: reserveAgain.updatedAt,
              },
            }),
          ),
          user.id,
          sale.id,
          placement.id,
          {
            status: 'MISSED',
            timezone: 'UTC',
          },
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(
        await db.telegramAdSalePlacement.findUniqueOrThrow({
          where: { id: placement.id },
        }),
      ).toMatchObject({ status: 'RESERVED', timezone: 'Europe/London' });

      const member = await db.workspaceMember.create({
        data: { workspaceId, userId: user.id, role: 'owner' },
      });
      const managed = await db.telegramManagedPost.create({
        data: {
          workspaceId,
          telegramChannelId: channel.id,
          title: 'Synthetic local edit fixture',
          assignedMemberId: member.id,
          status: 'DRAFT',
        },
      });
      const bound = await db.telegramAdSalePlacement.update({
        where: { id: placement.id },
        data: { managedPostId: managed.id },
      });
      // Post-only publication state change can happen before placement
      // projection. Do not silently turn a newly scheduled post into a local-only edit.
      await expect(
        updatePlacement(
          readThen(() =>
            second.telegramManagedPost.update({
              where: { id: managed.id },
              data: { status: 'SCHEDULED', scheduledAt: nextSchedule },
            }),
          ),
          user.id,
          sale.id,
          placement.id,
          {
            scheduledAt: new Date(
              nextSchedule.getTime() + 3_600_000,
            ).toISOString(),
            expectedUpdatedAt: bound.updatedAt.toISOString(),
          },
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(
        await db.telegramAdSalePlacement.findUniqueOrThrow({
          where: { id: placement.id },
        }),
      ).toMatchObject({ scheduledAt: nextSchedule, managedPostId: managed.id });

      // Generic local edit cannot rebind or detach the publication identity.
      await expect(
        updatePlacement(
          readThen(() => Promise.resolve()),
          user.id,
          sale.id,
          placement.id,
          {
            managedPostId: null,
            expectedUpdatedAt: bound.updatedAt.toISOString(),
          },
        ),
      ).rejects.toThrow('dedicated placement attach/detach');
      await expect(
        updatePlacement(
          readThen(() => Promise.resolve()),
          user.id,
          sale.id,
          placement.id,
          {
            telegramPostId: 'unrelated-synthetic-post',
            expectedUpdatedAt: bound.updatedAt.toISOString(),
          },
        ),
      ).rejects.toThrow('dedicated placement attach/detach');
      expect(
        await db.telegramAdSalePlacement.findUniqueOrThrow({
          where: { id: placement.id },
        }),
      ).toMatchObject({ managedPostId: managed.id, telegramPostId: null });
      let locked!: () => void, unlock!: () => void;
      const locking = new Promise<void>((resolve) => {
        locked = resolve;
      });
      const holding = new Promise<void>((resolve) => {
        unlock = resolve;
      });
      const publication = second.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "TelegramManagedPost" WHERE id=${managed.id} FOR UPDATE`;
        locked();
        await holding;
      });
      await locking;
      try {
        await expect(
          updatePlacement(
            readThen(() => Promise.resolve()),
            user.id,
            sale.id,
            placement.id,
            {
              timezone: 'UTC',
              expectedUpdatedAt: bound.updatedAt.toISOString(),
            },
          ),
        ).rejects.toBeInstanceOf(ConflictException);
      } finally {
        unlock();
        await publication;
      }
    } finally {
      await db.telegramAdSalePayment.deleteMany({ where: { workspaceId } });
      await db.transaction.deleteMany({ where: { workspaceId } });
      await db.workspace.delete({ where: { id: workspaceId } });
      await db.user.delete({ where: { id: user.id } });
    }
  }, 30_000);
});
