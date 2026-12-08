import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { RequestContextService } from '../../../common/request-context/request-context.service';
import type { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramAdSalesHttpAuthorizationService } from './telegram-ad-sales-http-authorization.service';
import { updatePlacement } from './telegram-ad-sales-placement-editing';
import { TelegramAdSalesPlacementEditReceiptsController } from './telegram-ad-sales-placement-edit-receipts.controller';
import { TelegramAdSalesPlacementEditReceiptsService } from './telegram-ad-sales-placement-edit-receipts.service';

const connectionString = process.env.AD_SALES_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Atomic Ad Sales placement edit receipt in PostgreSQL', () => {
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

  it('recovers exact committed intent, fences concurrent edits and rolls back on receipt failure', async () => {
    const workspace = await db.workspace.create({
      data: { name: 'Placement receipt QA', primaryCurrency: 'PLN' },
    });
    const users = await Promise.all(
      ['owner', 'other'].map(async (prefix) => {
        const user = await db.user.create({
          data: {
            email: `${prefix}-${randomUUID()}@example.invalid`,
            passwordHash: 'fixture',
            name: 'Receipt QA',
          },
        });
        await db.workspaceMember.create({
          data: { workspaceId: workspace.id, userId: user.id, role: 'owner' },
        });
        return user;
      }),
    );
    const [actor, other] = users;
    let app: INestApplication | undefined;
    const remote = jest.fn();
    try {
      const sale = await db.telegramAdSale.create({
        data: {
          workspaceId: workspace.id,
          advertiserName: 'Receipt QA',
          settlementCurrency: 'PLN',
        },
      });
      const channel = await db.telegramChannel.create({
        data: { workspaceId: workspace.id, title: 'Receipt QA' },
      });
      const placement = await db.telegramAdSalePlacement.create({
        data: {
          workspaceId: workspace.id,
          telegramAdSaleId: sale.id,
          telegramChannelId: channel.id,
          scheduledAt: new Date('2030-07-01T12:00:00Z'),
          timezone: 'UTC',
          pricingMode: 'MANUAL',
          expectedViews: 100,
          recommendedPrice: 100,
          minimumPrice: 80,
          agreedPrice: 100,
          currency: 'PLN',
        },
      });
      const scope = { headers: { 'x-workspace-id': workspace.id } };
      const service = (
        client: PrismaClient,
        beforeRead?: () => Promise<void>,
        loseAck = false,
      ) => {
        const auth = new WorkspaceAuthorizationService(
          client as PrismaService,
          new RequestContextService(),
          scope as never,
        );
        const operations: Parameters<typeof updatePlacement>[0] = {
          prisma: client as PrismaService,
          workspace: () => Promise.resolve(workspace.id),
          ensurePlacementBelongsToSale: async (
            workspaceId,
            saleId,
            placementId,
          ) => {
            const found = await client.telegramAdSalePlacement.findFirstOrThrow(
              {
                where: {
                  workspaceId,
                  telegramAdSaleId: saleId,
                  id: placementId,
                },
                include: {
                  managedPost: {
                    select: {
                      status: true,
                      scheduledAt: true,
                      scheduleMode: true,
                      sourceType: true,
                      sourceId: true,
                      updatedAt: true,
                    },
                  },
                },
              },
            );
            await beforeRead?.();
            return found;
          },
          mapPlacement: (row: unknown) => row,
          assertPlacementTransition: () => undefined,
          invalidateAvailabilityCache: () => {
            if (loseAck)
              throw new Error('Synthetic lost acknowledgement after commit');
          },
          notifyAdDeletionDueWorkChanged: () => undefined,
          notificationProjector: undefined,
          telegramManagedPostPublicationService: {
            scheduleManagedPost: remote,
          } as never,
        };
        return new TelegramAdSalesPlacementEditReceiptsService(
          client as PrismaService,
          auth,
          {
            updatePlacement: (
              ...args: Parameters<typeof updatePlacement> extends [
                unknown,
                ...infer Rest,
              ]
                ? Rest
                : never
            ) => updatePlacement(operations, ...args),
          } as never,
          new TelegramAdSalesHttpAuthorizationService(
            client as PrismaService,
            auth,
          ),
        );
      };
      const read = () =>
        db.telegramAdSalePlacement.findUniqueOrThrow({
          where: { id: placement.id },
        });
      const id = randomUUID();
      const edit = {
        expectedUpdatedAt: placement.updatedAt.toISOString(),
        agreedPrice: 120,
      };
      const receipt = await service(db, undefined, true).edit(
        actor.id,
        sale.id,
        placement.id,
        id,
        edit,
      );
      expect(receipt).toMatchObject({
        status: 'SUCCESS',
        placementId: placement.id,
        clientCommandId: id,
      });
      expect((await read()).agreedPrice.toNumber()).toBe(120);
      expect((await read()).updatedAt.toISOString()).toBe(
        receipt.resultUpdatedAt,
      );
      expect(
        await service(second).edit(actor.id, sale.id, placement.id, id, edit),
      ).toEqual(receipt);
      expect(
        await service(second).get(actor.id, sale.id, placement.id, id),
      ).toEqual(receipt);
      await expect(
        service(second).edit(actor.id, sale.id, placement.id, id, {
          ...edit,
          agreedPrice: 121,
        }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        service(second).get(other.id, sale.id, placement.id, id),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        service(second).get(actor.id, randomUUID(), placement.id, id),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        service(second).edit(
          actor.id,
          sale.id,
          placement.id,
          randomUUID(),
          edit,
        ),
      ).rejects.toMatchObject({ status: 409 });

      const before = await read();
      const raceId = randomUUID();
      let arrived = 0;
      let release!: () => void;
      const ready = new Promise<void>((resolve) => {
        release = resolve;
      });
      const gate = async () => {
        if (++arrived === 2) release();
        await ready;
      };
      const raceEdit = {
        expectedUpdatedAt: before.updatedAt.toISOString(),
        manualPriceReason: 'Race fixture',
      };
      const results = await Promise.allSettled([
        service(db, gate).edit(
          actor.id,
          sale.id,
          placement.id,
          raceId,
          raceEdit,
        ),
        service(second, gate).edit(
          actor.id,
          sale.id,
          placement.id,
          raceId,
          raceEdit,
        ),
      ]);
      const replay = await service(db).get(
        actor.id,
        sale.id,
        placement.id,
        raceId,
      );
      expect(results.some((result) => result.status === 'fulfilled')).toBe(
        true,
      );
      for (const result of results)
        if (result.status === 'fulfilled') expect(result.value).toEqual(replay);
      expect(
        await db.telegramAdSalePlacementEditReceipt.count({
          where: { workspaceId: workspace.id },
        }),
      ).toBe(2);
      expect((await read()).updatedAt.toISOString()).toBe(
        replay.resultUpdatedAt,
      );

      const beforeFailure = await read();
      const fail = db.$extends({
        query: {
          telegramAdSalePlacementEditReceipt: {
            create() {
              throw new Error('Synthetic receipt insert failure');
            },
          },
        },
      }) as unknown as PrismaClient;
      const badId = randomUUID();
      await expect(
        service(fail).edit(actor.id, sale.id, placement.id, badId, {
          expectedUpdatedAt: beforeFailure.updatedAt.toISOString(),
          agreedPrice: 150,
        }),
      ).rejects.toThrow('Synthetic receipt insert failure');
      expect(await read()).toEqual(beforeFailure);
      await expect(
        service(second).get(actor.id, sale.id, placement.id, badId),
      ).rejects.toMatchObject({ status: 404 });

      const module = await Test.createTestingModule({
        controllers: [TelegramAdSalesPlacementEditReceiptsController],
        providers: [
          {
            provide: TelegramAdSalesPlacementEditReceiptsService,
            useValue: service(db),
          },
        ],
      })
        .overrideGuard(JwtAuthGuard)
        .useValue({
          canActivate: (context: import('@nestjs/common').ExecutionContext) => {
            context
              .switchToHttp()
              .getRequest<{ user: { sub: string } }>().user = { sub: actor.id };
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
      const url = `/telegram-ad-sales/${sale.id}/placements/${placement.id}/edit-receipts`;
      const command = randomUUID();
      await request(server)
        .post(url)
        .send({ clientCommandId: command, edit: { timezone: 'Europe/Warsaw' } })
        .expect(400);
      await request(server)
        .post(url)
        .send({
          clientCommandId: command,
          edit: {
            expectedUpdatedAt: beforeFailure.updatedAt.toISOString(),
            managedPostId: null,
          },
        })
        .expect(400);
      const response = await request(server)
        .post(url)
        .send({
          clientCommandId: command,
          edit: {
            expectedUpdatedAt: beforeFailure.updatedAt.toISOString(),
            timezone: 'Europe/Warsaw',
          },
        })
        .expect(202);
      expect(response.body).toMatchObject({ status: 'SUCCESS' });
      await request(server)
        .get(`${url}/${command}`)
        .expect(200, response.body as object);
      expect(remote).not.toHaveBeenCalled();

      const ownRole = await db.workspaceRoleDefinition.create({
        data: {
          workspaceId: workspace.id,
          name: 'Own edit only',
          mode: 'ALLOWLIST',
          permissions: {
            create: [
              { permissionKey: 'adSales.sales.view', effect: 'ALLOW' },
              { permissionKey: 'adSales.sales.editOwn', effect: 'ALLOW' },
            ],
          },
        },
      });
      await db.workspaceMember.updateMany({
        where: { workspaceId: workspace.id, userId: other.id },
        data: { role: 'member' },
      });
      await db.workspaceMember.updateMany({
        where: { workspaceId: workspace.id, userId: other.id },
        data: { roleDefinitionId: ownRole.id },
      });
      const unauthorizedPreflight = jest.fn();
      await expect(
        service(second, unauthorizedPreflight).edit(
          other.id,
          sale.id,
          placement.id,
          randomUUID(),
          edit,
        ),
      ).rejects.toMatchObject({ status: 404 });
      expect(unauthorizedPreflight).not.toHaveBeenCalled();

      const managedOwner = await db.workspaceMember.findFirstOrThrow({
        where: { workspaceId: workspace.id, userId: other.id },
      });
      const managed = await db.telegramManagedPost.create({
        data: {
          workspaceId: workspace.id,
          telegramChannelId: channel.id,
          title: 'Synthetic receipt schedule',
          assignedMemberId: managedOwner.id,
          status: 'SCHEDULED',
          scheduledAt: placement.scheduledAt,
        },
      });
      const bound = await db.telegramAdSalePlacement.update({
        where: { id: placement.id },
        data: { status: 'SCHEDULED', managedPostId: managed.id },
      });
      const remoteId = randomUUID();
      await expect(
        service(second).edit(actor.id, sale.id, placement.id, remoteId, {
          expectedUpdatedAt: bound.updatedAt.toISOString(),
          scheduledAt: new Date(
            bound.scheduledAt.getTime() + 60_000,
          ).toISOString(),
        }),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        service(second).get(actor.id, sale.id, placement.id, remoteId),
      ).rejects.toMatchObject({ status: 404 });
      expect(remote).not.toHaveBeenCalled();
      expect(await read()).toEqual(bound);

      const bot = await db.telegramBotIntegration.create({
        data: { workspaceId: workspace.id, label: 'Synthetic local publisher' },
      });
      const originalAt = new Date('2030-07-01T18:10:00Z');
      const targetAt = new Date('2030-07-01T10:10:00Z');
      const local = await db.telegramManagedPost.update({
        where: { id: managed.id },
        data: {
          scheduleMode: 'LOCAL',
          sourceType: 'BOT',
          sourceId: bot.id,
          scheduledAt: originalAt,
          telegramRemoteStatus: 'NONE',
        },
      });
      const localPlacement = await db.telegramAdSalePlacement.update({
        where: { id: placement.id },
        data: { scheduledAt: originalAt, scheduledManagedAt: originalAt },
      });
      const localCommand = randomUUID();
      const localEdit = {
        expectedUpdatedAt: localPlacement.updatedAt.toISOString(),
        expectedManagedPostId: managed.id,
        expectedManagedPostUpdatedAt: local.updatedAt.toISOString(),
        originalManagedScheduledAt: originalAt.toISOString(),
        scheduledAt: targetAt.toISOString(),
      };
      const localReceipt = await service(db, undefined, true).edit(
        actor.id,
        sale.id,
        placement.id,
        localCommand,
        localEdit,
      );
      expect(localReceipt.publicationReschedule).toMatchObject({
        managedPostId: managed.id,
        sourceId: bot.id,
        originalScheduledAt: originalAt.toISOString(),
        scheduledAt: targetAt.toISOString(),
        expectedRevision: local.updatedAt.toISOString(),
        originalPlacementScheduledAt: originalAt.toISOString(),
      });
      expect(
        await service(second).edit(
          actor.id,
          sale.id,
          placement.id,
          localCommand,
          localEdit,
        ),
      ).toEqual(localReceipt);
      expect(
        await db.telegramManagedPost.findUniqueOrThrow({
          where: { id: managed.id },
        }),
      ).toMatchObject({
        scheduledAt: targetAt,
        status: 'SCHEDULED',
        sourceId: bot.id,
      });
      expect(await read()).toMatchObject({
        scheduledAt: targetAt,
        scheduledManagedAt: targetAt,
      });
      expect(remote).not.toHaveBeenCalled();
      const current = await read();
      const claimed = await db.telegramManagedPost.update({
        where: { id: managed.id },
        data: {
          deliveryClaimOwner: randomUUID(),
          deliveryClaimExpiresAt: new Date(Date.now() + 60_000),
        },
      });
      await expect(
        service(second).edit(actor.id, sale.id, placement.id, randomUUID(), {
          expectedUpdatedAt: current.updatedAt.toISOString(),
          expectedManagedPostId: managed.id,
          expectedManagedPostUpdatedAt: claimed.updatedAt.toISOString(),
          originalManagedScheduledAt: targetAt.toISOString(),
          scheduledAt: new Date(+targetAt + 60_000).toISOString(),
        }),
      ).rejects.toMatchObject({ status: 409 });
      expect(await read()).toEqual(current);
      await db.telegramManagedPost.update({
        where: { id: managed.id },
        data: { deliveryClaimOwner: null, deliveryClaimExpiresAt: null },
      });

      const beforeRevoke = await read();
      const revoke = async () => {
        await second.workspaceMember.deleteMany({
          where: { workspaceId: workspace.id, userId: actor.id },
        });
      };
      await expect(
        service(db, revoke).edit(
          actor.id,
          sale.id,
          placement.id,
          randomUUID(),
          {
            expectedUpdatedAt: beforeRevoke.updatedAt.toISOString(),
            agreedPrice: 170,
          },
        ),
      ).rejects.toMatchObject({ status: 403 });
      expect(await read()).toEqual(beforeRevoke);
    } finally {
      await app?.close();
      await db.workspace.delete({ where: { id: workspace.id } });
      await db.user.deleteMany({
        where: { id: { in: users.map((user) => user.id) } },
      });
    }
  });
});
