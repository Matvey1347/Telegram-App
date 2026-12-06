import { randomUUID } from 'node:crypto';
import { type ExecutionContext, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import type {
  TelegramAdSaleLocalEditReceipt,
  TelegramAdSaleLocalEditReceiptRequest,
} from '@telegram-system/shared';
import type { Request } from 'express';
import request from 'supertest';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { RequestContextService } from '../../../common/request-context/request-context.service';
import { ResponseCacheService } from '../../../common/response-cache.service';
import type { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { paymentInclude } from './telegram-ad-sale-payment-write';
import { TelegramAdSalesLocalEditReceiptController } from './telegram-ad-sales-local-edit-receipt.controller';
import { TelegramAdSalesLocalEditReceiptService } from './telegram-ad-sales-local-edit-receipt.service';

const connectionString = process.env.AD_SALES_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration(
  'Atomic descriptive sale and payment-note receipts in PostgreSQL',
  () => {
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
      second = new PrismaClient({
        adapter: new PrismaPg({ connectionString }),
      });
    });
    afterAll(async () => {
      await Promise.all([db?.$disconnect(), second?.$disconnect()]);
    });

    async function fixture(
      workspaceId: string,
      actorId: string,
      otherId: string,
    ) {
      const member = await db.workspaceMember.create({
        data: { workspaceId, userId: actorId, role: 'owner' },
      });
      await db.workspaceMember.create({
        data: { workspaceId, userId: otherId, role: 'owner' },
      });
      const channel = await db.telegramChannel.create({
        data: { workspaceId, title: 'Synthetic notes channel' },
      });
      const sale = await db.telegramAdSale.create({
        data: {
          workspaceId,
          title: 'Synthetic notes deal',
          advertiserName: 'QA buyer',
          assignedMemberId: member.id,
          settlementCurrency: 'PLN',
          status: 'RESERVED',
          returnComment: 'Original terms',
        },
      });
      const placements = await Promise.all(
        [0, 1].map((i) =>
          db.telegramAdSalePlacement.create({
            data: {
              workspaceId,
              telegramAdSaleId: sale.id,
              telegramChannelId: channel.id,
              status: 'RESERVED',
              scheduledAt: new Date(Date.UTC(2042, 2, 1, i + 12)),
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
      const account = await db.account.create({
        data: { workspaceId, name: 'Synthetic notes cash', currency: 'PLN' },
      });
      const payments = await Promise.all(
        [0, 1].map(async (i) => {
          const paidAt = new Date(Date.UTC(2041, 2, i + 1));
          const notes = 'Original note ' + i;
          const transaction = await db.transaction.create({
            data: {
              workspaceId,
              accountId: account.id,
              type: 'income',
              category: 'Advertising',
              amount: 100,
              currency: 'PLN',
              amountInPrimaryCurrency: 100,
              exchangeRateToPrimary: 1,
              date: paidAt,
              description: notes,
            },
          });
          return db.telegramAdSalePayment.create({
            data: {
              workspaceId,
              telegramAdSaleId: sale.id,
              accountId: account.id,
              transactionId: transaction.id,
              amount: 100,
              currency: 'PLN',
              amountInPrimaryCurrency: 100,
              exchangeRateToPrimary: 1,
              paidAt,
              notes,
              allocations: {
                create: placements.map((placement) => ({
                  workspaceId,
                  telegramAdSalePlacementId: placement.id,
                  amount: 50,
                  currency: 'PLN',
                  amountInPrimaryCurrency: 50,
                })),
              },
            },
            include: paymentInclude,
          });
        }),
      );
      const cache = new ResponseCacheService();
      function service(client = db, scope = workspaceId) {
        return new TelegramAdSalesLocalEditReceiptService(
          client as PrismaService,
          new WorkspaceAuthorizationService(
            client as PrismaService,
            new RequestContextService(),
            { headers: { 'x-workspace-id': scope } } as unknown as Request,
          ),
          cache,
        );
      }
      const input = (): TelegramAdSaleLocalEditReceiptRequest => ({
        clientCommandId: randomUUID(),
        expectedSaleUpdatedAt: sale.updatedAt.toISOString(),
        metadata: {
          expected: {
            returnType: sale.returnType,
            returnComment: sale.returnComment,
            origin: sale.origin,
          },
          changes: { returnComment: ' New terms ' },
        },
        paymentNotes: payments.map((payment, i) => ({
          paymentId: payment.id,
          expectedUpdatedAt: payment.updatedAt.toISOString(),
          expected: {
            accountId: payment.accountId,
            transactionId: payment.transactionId,
            amount: payment.amount.toFixed(),
            currency: payment.currency,
            amountInPrimaryCurrency: payment.amountInPrimaryCurrency.toFixed(),
            exchangeRateToPrimary: payment.exchangeRateToPrimary.toFixed(),
            paidAt: payment.paidAt.toISOString(),
            notes: payment.notes,
            allocations: payment.allocations.map((a) => ({
              placementId: a.telegramAdSalePlacementId,
              amount: a.amount.toFixed(),
              currency: a.currency,
              amountInPrimaryCurrency: a.amountInPrimaryCurrency.toFixed(),
            })),
          },
          notes: ' Edited note ' + i + ' ',
        })),
      });
      const readPayment = (i: number) =>
        db.telegramAdSalePayment.findUniqueOrThrow({
          where: { id: payments[i].id },
          include: paymentInclude,
        });
      const readSale = () =>
        db.telegramAdSale.findUniqueOrThrow({ where: { id: sale.id } });
      const count = () =>
        db.telegramAdSaleLocalEditReceipt.count({ where: { workspaceId } });
      const edit = (payload = input(), client = db) =>
        service(client).edit(actorId, sale.id, payload);
      return {
        member,
        sale,
        payments,
        actorId,
        otherId,
        workspaceId,
        service,
        input,
        readPayment,
        readSale,
        count,
        edit,
      };
    }
    async function withFixture(
      run: (f: Awaited<ReturnType<typeof fixture>>) => Promise<void>,
    ) {
      const workspace = await db.workspace.create({
        data: { name: 'Local notes QA', primaryCurrency: 'PLN' },
      });
      const users = await db.user.createManyAndReturn({
        data: ['Actor', 'Other'].map((name) => ({
          name,
          email: randomUUID() + '@example.invalid',
          passwordHash: 'fixture',
        })),
      });
      try {
        await run(await fixture(workspace.id, users[0].id, users[1].id));
      } finally {
        await db.telegramAdSalePayment.deleteMany({
          where: { workspaceId: workspace.id },
        });
        await db.transaction.deleteMany({
          where: { workspaceId: workspace.id },
        });
        await db.workspace.delete({ where: { id: workspace.id } });
        await db.user.deleteMany({
          where: { id: { in: users.map(({ id }) => id) } },
        });
      }
    }

    it('commits metadata and all notes atomically, proves exact replay after flag off, and preserves finance', async () => {
      await withFixture(async (f) => {
        const flag = process.env.AD_SALES_LOCAL_EDIT_RECEIPT_ENABLED;
        const runtime = process.env.TELEGRAM_BOT_RUNTIME_ENVIRONMENT;
        let app: INestApplication | undefined;
        try {
          delete process.env.AD_SALES_LOCAL_EDIT_RECEIPT_ENABLED;
          delete process.env.TELEGRAM_BOT_RUNTIME_ENVIRONMENT;
          const module = await Test.createTestingModule({
            controllers: [TelegramAdSalesLocalEditReceiptController],
            providers: [
              {
                provide: TelegramAdSalesLocalEditReceiptService,
                useValue: f.service(),
              },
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
          await app.init();
          const server = app.getHttpServer() as import('node:http').Server;
          const path =
            '/telegram-ad-sales/' + f.sale.id + '/local-edit-receipts';
          const payload = f.input();
          await request(server).post(path).send(payload).expect(503);
          expect(await f.count()).toBe(0);
          process.env.AD_SALES_LOCAL_EDIT_RECEIPT_ENABLED = 'true';
          const response = await request(server)
            .post(path)
            .send(payload)
            .expect(200);
          expect(response.headers['cache-control']).toBe('private, no-store');
          expect(response.body).toMatchObject({
            status: 'SUCCESS',
            metadataApplied: true,
            clientCommandId: payload.clientCommandId,
          });
          expect(
            (response.body as TelegramAdSaleLocalEditReceipt).payments,
          ).toHaveLength(2);
          const updated = await f.readSale();
          expect(updated).toEqual({
            ...f.sale,
            returnComment: 'New terms',
            updatedAt: updated.updatedAt,
          });
          expect(updated.updatedAt.getTime()).toBeGreaterThan(
            f.sale.updatedAt.getTime(),
          );
          for (let i = 0; i < 2; i++) {
            const current = await f.readPayment(i);
            const note = 'Edited note ' + i;
            expect(current).toEqual({
              ...f.payments[i],
              notes: note,
              updatedAt: current.updatedAt,
              transaction: {
                ...f.payments[i].transaction,
                description: note,
                updatedAt: current.transaction!.updatedAt,
              },
              allocations: current.allocations,
            });
            expect(
              [...current.allocations].sort((a, b) => a.id.localeCompare(b.id)),
            ).toEqual(
              [...f.payments[i].allocations].sort((a, b) =>
                a.id.localeCompare(b.id),
              ),
            );
            expect(current.updatedAt.getTime()).toBeGreaterThan(
              f.payments[i].updatedAt.getTime(),
            );
          }
          payload.paymentNotes.reverse();
          payload.paymentNotes.forEach((p) => p.expected.allocations.reverse());
          expect(await f.edit(payload, second)).toEqual(response.body);
          await request(server)
            .post(path)
            .send({
              ...payload,
              metadata: {
                ...payload.metadata,
                changes: { returnComment: 'Other terms' },
              },
            })
            .expect(409);
          await expect(
            f.service().get(f.otherId, f.sale.id, payload.clientCommandId),
          ).rejects.toMatchObject({ status: 404 });
          await expect(
            f
              .service()
              .get(f.actorId, 'different-sale', payload.clientCommandId),
          ).rejects.toMatchObject({ status: 404 });
          delete process.env.AD_SALES_LOCAL_EDIT_RECEIPT_ENABLED;
          const recovered = await request(server)
            .get(path + '/' + payload.clientCommandId)
            .expect(200);
          expect(recovered.headers['cache-control']).toBe('private, no-store');
          expect(recovered.body).toEqual(response.body);
          expect(await f.count()).toBe(1);
          const row = await db.telegramAdSaleLocalEditReceipt.findFirstOrThrow({
            where: { workspaceId: f.workspaceId },
          });
          expect(JSON.stringify(row)).not.toContain('New terms');
          expect(JSON.stringify(row)).not.toContain('Edited note');
        } finally {
          if (flag === undefined)
            delete process.env.AD_SALES_LOCAL_EDIT_RECEIPT_ENABLED;
          else process.env.AD_SALES_LOCAL_EDIT_RECEIPT_ENABLED = flag;
          if (runtime === undefined)
            delete process.env.TELEGRAM_BOT_RUNTIME_ENVIRONMENT;
          else process.env.TELEGRAM_BOT_RUNTIME_ENVIRONMENT = runtime;
          await app?.close();
        }
      });
    });

    it.each(['sale', 'notes', 'amount', 'allocation'] as const)(
      'fails closed on same-millisecond %s drift without partial writes',
      async (kind) => {
        await withFixture(async (f) => {
          const payload = f.input();
          if (kind === 'sale')
            await second.$executeRaw`UPDATE "TelegramAdSale" SET "returnComment"='Concurrent terms' WHERE id=${f.sale.id}`;
          if (kind === 'notes')
            await second.$executeRaw`UPDATE "TelegramAdSalePayment" SET notes='Concurrent note' WHERE id=${f.payments[1].id}`;
          if (kind === 'amount')
            await second.$executeRaw`UPDATE "TelegramAdSalePayment" SET amount=99 WHERE id=${f.payments[1].id}`;
          if (kind === 'allocation')
            await second.$executeRaw`UPDATE "TelegramAdSalePaymentAllocation" SET amount=49 WHERE id=${f.payments[1].allocations[0].id}`;
          const prior = await f.readSale();
          await expect(f.edit(payload)).rejects.toMatchObject({ status: 409 });
          expect(await f.readPayment(0)).toMatchObject({
            notes: f.payments[0].notes,
            transaction: { description: f.payments[0].notes },
          });
          expect(await f.readSale()).toEqual(prior);
          expect(await f.count()).toBe(0);
        });
      },
    );

    it('does not change any note if another linked cash transaction is inconsistent', async () => {
      await withFixture(async (f) => {
        await second.transaction.update({
          where: { id: f.payments[1].transactionId! },
          data: { amount: 999 },
        });
        await expect(f.edit()).rejects.toMatchObject({ status: 400 });
        expect(await f.readPayment(0)).toMatchObject({
          notes: f.payments[0].notes,
          transaction: { description: f.payments[0].notes },
        });
        expect(await f.readSale()).toEqual(f.sale);
        expect(await f.count()).toBe(0);
      });
    });

    it('rolls back all local effects when writing the receipt fails at commit boundary', async () => {
      await withFixture(async (f) => {
        const failing = db.$extends({
          query: {
            telegramAdSaleLocalEditReceipt: {
              async create({ args, query }) {
                await query(args);
                throw new Error('Synthetic receipt write failure');
              },
            },
          },
        }) as unknown as PrismaClient;
        await expect(f.edit(f.input(), failing)).rejects.toThrow(
          'Synthetic receipt write failure',
        );
        expect(await f.readSale()).toEqual(f.sale);
        for (let i = 0; i < 2; i++) {
          expect(await f.readPayment(i)).toMatchObject({
            notes: f.payments[i].notes,
            updatedAt: f.payments[i].updatedAt,
            transaction: { description: f.payments[i].notes },
          });
        }
        expect(await f.count()).toBe(0);
      });
    });

    it('rejects unsupported, duplicate, no-op and inexact date edits', async () => {
      await withFixture(async (f) => {
        const payload = f.input();
        const bad = [
          {
            ...payload,
            metadata: {
              ...payload.metadata,
              changes: { sellerMemberId: f.member.id },
            },
          },
          {
            ...payload,
            paymentNotes: [payload.paymentNotes[0], payload.paymentNotes[0]],
          },
          { ...payload, metadata: undefined, paymentNotes: [] },
          { ...payload, expectedSaleUpdatedAt: '2042-02-31T12:00:00Z' },
          { ...payload, expectedSaleUpdatedAt: '2042-02-01T12:00:00' },
          {
            ...payload,
            paymentNotes: [
              {
                ...payload.paymentNotes[0],
                notes: payload.paymentNotes[0].expected.notes,
              },
            ],
          },
          {
            ...payload,
            paymentNotes: [{ ...payload.paymentNotes[0], amount: 123 }],
          },
        ];
        for (const candidate of bad) {
          await expect(
            f.service().edit(f.actorId, f.sale.id, candidate),
          ).rejects.toMatchObject({ status: 400 });
        }
        expect(await f.count()).toBe(0);
      });
    });

    it('checks registerPayment and editOwn against fresh authorization and permits metadata alone', async () => {
      await withFixture(async (f) => {
        const role = await db.workspaceRoleDefinition.create({
          data: {
            workspaceId: f.workspaceId,
            name: 'Own metadata only',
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
          where: { id: f.member.id },
          data: { role: 'member' },
        });
        await db.workspaceMember.update({
          where: { id: f.member.id },
          data: { roleDefinitionId: role.id },
        });
        await expect(f.edit()).rejects.toMatchObject({ status: 403 });
        const metadata = { ...f.input(), paymentNotes: [] };
        await db.telegramAdSale.update({
          where: { id: f.sale.id },
          data: { assignedMemberId: null, updatedAt: f.sale.updatedAt },
        });
        await expect(f.edit(metadata)).rejects.toMatchObject({ status: 404 });
        await db.telegramAdSale.update({
          where: { id: f.sale.id },
          data: { assignedMemberId: f.member.id, updatedAt: f.sale.updatedAt },
        });
        expect(await f.edit(metadata)).toMatchObject({
          status: 'SUCCESS',
          metadataApplied: true,
          payments: [],
        });
        expect(await f.count()).toBe(1);
      });
    });

    it('serializes competing commands and keeps one receipt with one complete outcome', async () => {
      await withFixture(async (f) => {
        const first = f.input();
        const other = f.input();
        other.paymentNotes[0].notes = 'Competing edit';
        const results = await Promise.allSettled([
          f.edit(first),
          f.edit(other, second),
        ]);
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        expect(results.find((r) => r.status === 'rejected')).toMatchObject({
          reason: { status: 409 },
        });
        expect(await f.count()).toBe(1);
        const winner = results[0].status === 'fulfilled' ? first : other;
        expect((await f.readPayment(0)).notes).toBe(
          winner.paymentNotes[0].notes?.trim(),
        );
        expect((await f.readPayment(1)).notes).toBe(
          winner.paymentNotes[1].notes?.trim(),
        );
      });
    });
  },
);
