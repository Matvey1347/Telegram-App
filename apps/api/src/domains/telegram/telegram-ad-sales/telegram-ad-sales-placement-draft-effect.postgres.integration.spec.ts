import {
  enqueueNativePublicationNotification,
  skipIneligibleNativePublicationNotification,
} from './telegram-ad-sales-native-publication-notification.store';
import { readProtectedConfirmationActor } from './telegram-ad-sales-protected-confirmation-eligibility';
import {
  claimManualPublicationRead,
  releaseManualPublicationRead,
} from './telegram-ad-sales-native-publication-manual-lease';
import {
  claimNativePublicationDue,
  recoverUnarmedNativePublicationDue,
  assertLiveNativePublicationDue,
  settleNativePublicationDueFailure,
} from './telegram-ad-sales-native-publication-due.store';
import { TelegramAdSalesNativePublicationController } from './telegram-ad-sales-native-publication.controller';
import { TelegramAdSalesPlacementNativePublicationService } from './telegram-ad-sales-placement-native-publication.service';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import {
  type ExecutionContext,
  type INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { TelegramAdSalesPlacementDraftScheduleController } from './telegram-ad-sales-placement-draft-schedule.controller';
import { RequestContextService } from '../../../common/request-context/request-context.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { TelegramManagedPostCommandService } from '../telegram-channels/telegram-managed-post-command.service';
import { TelegramManagedPostGroupPresentationService } from '../telegram-channels/telegram-managed-post-group-presentation.service';
import { TelegramManagedPostMediaStorageService } from '../telegram-channels/telegram-managed-post-media-storage.service';
import { TelegramManagedPostRevisionStore } from '../telegram-channels/telegram-managed-post-revision.store';
import { TelegramPostGroupsService } from '../telegram-channels/telegram-post-groups.service';
import { TelegramPostGroupStore } from '../telegram-channels/telegram-post-group.store';
import { createManagedPostFromPlacement } from './telegram-ad-sales-placement-editing';
import {
  reconcilePublishedPlacement,
  schedulePlacement,
} from './telegram-ad-sales-publication-lifecycle';
import { reconcileAdSalePlacementProjection } from './telegram-ad-sales-reconcile-placement';
import { deleteSale } from './telegram-ad-sales-sale-records';
import {
  cancelAdSaleRecords,
  deleteAdSaleRecords,
} from './telegram-ad-sales-lifecycle-records';
import {
  deletePlacementMessagesWithMtproto,
  deletePublishedPlacement,
  retryDeletion,
} from './telegram-ad-sales-placement-deletion';
import { TelegramManagedPostRemoteDeletionService } from '../telegram-channels/telegram-managed-post-remote-deletion.service';
import type { TelegramAdSalesService } from './telegram-ad-sales.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramAdSalesHttpAuthorizationService } from './telegram-ad-sales-http-authorization.service';
import { TelegramAdSalesPlacementDraftScheduleAdmissionService } from './telegram-ad-sales-placement-draft-schedule-admission.service';
import { TelegramAdSalesPlacementDraftScheduleWorker } from './telegram-ad-sales-placement-draft-schedule-worker.service';
import { TelegramManagedPostInitialNativeReconciliationService } from '../telegram-channels/telegram-managed-post-initial-native-reconciliation.service';
import { claimPlacementDraftSchedule } from './telegram-ad-sales-placement-draft-schedule-store';
import {
  managedPostScheduleAdmission,
  persistLocalManagedPostSchedule,
  releaseManagedPostSchedule,
  type ManagedPostScheduleCheckpoints,
} from '../telegram-channels/telegram-managed-post-schedule-admission';

const connectionString = process.env.AD_SALES_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Ad Sales draft creation effect in PostgreSQL', () => {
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

  it('rolls back draft and group on checkpoint failure and rejects same-millisecond lifecycle drift', async () => {
    const workspace = await db.workspace.create({
      data: { name: 'Synthetic draft effect QA', primaryCurrency: 'PLN' },
    });
    const actor = await db.user.create({
      data: {
        email: `ad-draft-effect-${randomUUID()}@example.invalid`,
        passwordHash: 'fixture',
        name: 'Synthetic actor',
      },
    });
    let app: INestApplication | undefined;
    const initialFlag = process.env.AD_SALES_PLACEMENT_DRAFT_SCHEDULE_ENABLED;
    try {
      const member = await db.workspaceMember.create({
        data: { workspaceId: workspace.id, userId: actor.id, role: 'owner' },
      });
      const channel = await db.telegramChannel.create({
        data: { workspaceId: workspace.id, title: 'Synthetic channel' },
      });
      const sale = await db.telegramAdSale.create({
        data: {
          workspaceId: workspace.id,
          advertiserName: 'Synthetic deal',
          settlementCurrency: 'PLN',
          status: 'RESERVED',
        },
      });
      const placement = await db.telegramAdSalePlacement.create({
        data: {
          workspaceId: workspace.id,
          telegramAdSaleId: sale.id,
          telegramChannelId: channel.id,
          scheduledAt: new Date('2030-07-01T10:00:00Z'),
          timezone: 'UTC',
          status: 'RESERVED',
          pricingMode: 'MANUAL',
          deleteAfterHoursSnapshot: 24,
          expectedViews: 10,
          agreedPrice: 100,
          minimumPrice: 80,
          recommendedPrice: 100,
          currency: 'PLN',
        },
      });
      const prisma = db as PrismaService;
      const workspaces = new WorkspaceService(
        prisma,
        new RequestContextService(),
        {
          headers: { 'x-workspace-id': workspace.id },
        } as never,
      );
      const presentation = new TelegramManagedPostGroupPresentationService(
        prisma,
      );
      const groupStore = new TelegramPostGroupStore(
        prisma,
        {} as never,
        presentation,
      );
      const groups = new TelegramPostGroupsService(
        prisma,
        workspaces,
        {} as never,
        {} as never,
        presentation,
        groupStore,
      );
      const commands = new TelegramManagedPostCommandService(
        prisma,
        workspaces,
        {} as never,
        { findOne: () => Promise.resolve(channel) } as never,
        presentation,
        groups,
        {} as never,
        new TelegramManagedPostMediaStorageService({} as never),
        new TelegramManagedPostRevisionStore(prisma),
      );
      const operations: Parameters<typeof createManagedPostFromPlacement>[0] = {
        prisma,
        workspace: () => Promise.resolve(workspace.id),
        getSaleDetails: () =>
          Promise.reject(new Error('Expected exact placement read')),
        telegramManagedPostCommandService: commands,
        telegramPostGroupsService: groups,
      };
      const run = (
        callbacks: Pick<
          NonNullable<Parameters<typeof createManagedPostFromPlacement>[5]>,
          'beforeCreation' | 'afterAttachment'
        >,
      ) =>
        createManagedPostFromPlacement(
          operations,
          actor.id,
          sale.id,
          placement.id,
          {
            title: 'Synthetic creative',
            text: 'Fixture content',
            assignedMemberId: member.id,
          },
          {
            channelId: channel.id,
            bookedAt: placement.scheduledAt,
            expectedPlacementUpdatedAt: placement.updatedAt,
            ...callbacks,
          },
        );
      const counts = () =>
        Promise.all([
          db.telegramManagedPost.count({
            where: { workspaceId: workspace.id },
          }),
          db.postGroup.count({ where: { workspaceId: workspace.id } }),
        ]);
      await expect(
        run({
          beforeCreation: () => Promise.resolve(),
          afterAttachment: () =>
            Promise.reject(new Error('checkpoint unavailable')),
        }),
      ).rejects.toThrow('checkpoint unavailable');
      expect(await counts()).toEqual([0, 0]);
      expect(
        await db.telegramAdSalePlacement.findUniqueOrThrow({
          where: { id: placement.id },
        }),
      ).toEqual(placement);

      await expect(
        run({
          beforeCreation: async () => {
            await second.telegramAdSalePlacement.update({
              where: { id: placement.id },
              data: {
                scheduledManagedAt: placement.scheduledAt,
                updatedAt: placement.updatedAt,
              },
            });
          },
          afterAttachment: () => Promise.resolve(),
        }),
      ).rejects.toThrow('The ad placement changed');
      expect(await counts()).toEqual([0, 0]);
      await second.telegramAdSalePlacement.update({
        where: { id: placement.id },
        data: { scheduledManagedAt: null, updatedAt: placement.updatedAt },
      });

      let linkedId: string | undefined;
      await run({
        beforeCreation: () => Promise.resolve(),
        afterAttachment: async (tx, postId) => {
          const attached = await tx.telegramAdSalePlacement.findUniqueOrThrow({
            where: { id: placement.id },
          });
          expect(attached.managedPostId).toBe(postId);
          expect(attached.updatedAt.getTime()).toBeGreaterThan(
            placement.updatedAt.getTime(),
          );
          linkedId = postId;
        },
      });
      expect(await counts()).toEqual([1, 1]);
      expect(
        (
          await db.telegramAdSalePlacement.findUniqueOrThrow({
            where: { id: placement.id },
          })
        ).managedPostId,
      ).toBe(linkedId);
      await expect(
        run({ afterAttachment: () => Promise.resolve() }),
      ).rejects.toMatchObject({ status: 409 });
      expect(await counts()).toEqual([1, 1]);
      const authorization = new WorkspaceAuthorizationService(
        prisma,
        new RequestContextService(),
        { headers: { 'x-workspace-id': workspace.id } } as never,
      );
      const access = new TelegramAdSalesHttpAuthorizationService(
        prisma,
        authorization,
      );
      const admission =
        new TelegramAdSalesPlacementDraftScheduleAdmissionService(
          prisma,
          authorization,
          access,
          new TelegramManagedPostMediaStorageService({} as never),
        );
      const createEffect = (
        ...args: Parameters<
          TelegramAdSalesService['createManagedPostFromPlacement']
        >
      ) => createManagedPostFromPlacement(operations, ...args);
      const controlledSchedule = jest.fn(
        async (
          _actor: string,
          channelId: string,
          postId: string,
          dto: { scheduledAt: string },
          _progress: unknown,
          checkpoints?: ManagedPostScheduleCheckpoints,
        ) => {
          expect(checkpoints?.initialScheduleOnly).toBe(true);
          const post = await prisma.telegramManagedPost.findFirstOrThrow({
            where: {
              id: postId,
              workspaceId: workspace.id,
              telegramChannelId: channelId,
            },
          });
          if (checkpoints?.beforePreparationPersist)
            await prisma.$transaction(checkpoints.beforePreparationPersist);
          return persistLocalManagedPostSchedule(
            prisma,
            post,
            new Date(dto.scheduledAt),
            { sourceId: 'synthetic-bot', sourceType: 'BOT' },
            checkpoints?.beforeLocalPersist,
            checkpoints?.afterSchedulePersisted,
          );
        },
      );
      const scheduleOperations: Parameters<typeof schedulePlacement>[0] = {
        ...operations,
        assertPlacementTransition: () => undefined,
        botConfirmation: {} as never,
        appendPlacementFinancials: (row: unknown) => row,
        mapPlacement: (row: unknown) => row,
        telegramManagedPostPublicationService: {
          scheduleManagedPost: controlledSchedule,
        } as never,
      };
      const sales = {
        createManagedPostFromPlacement: createEffect,
        schedulePlacement: (
          ...args: Parameters<TelegramAdSalesService['schedulePlacement']>
        ) => schedulePlacement(scheduleOperations, ...args),
      };
      const worker = new TelegramAdSalesPlacementDraftScheduleWorker(prisma, {
        registerRequestByContextId: jest.fn(),
        resolve: (target: { name: string }) =>
          Promise.resolve(
            target.name === 'TelegramAdSalesService' ? sales : access,
          ),
      } as never);
      async function admitNext(
        submit = true,
        bookedAt?: Date,
        targetSaleId = sale.id,
      ) {
        const fields = {
          ...placement,
          id: undefined,
          updatedAt: undefined,
          createdAt: undefined,
        };
        const target = await db.telegramAdSalePlacement.create({
          data: {
            ...fields,
            telegramAdSaleId: targetSaleId,
            scheduledAt:
              bookedAt ??
              new Date(
                placement.scheduledAt.getTime() + (await counts())[0] * 60_000,
              ),
          },
        });
        const command = {
          clientCommandId: randomUUID(),
          expectedUpdatedAt: target.updatedAt.toISOString(),
          expectedChannelId: channel.id,
          expectedBookedAt: target.scheduledAt.toISOString(),
          draft: { title: 'Durable creative', text: 'Fixture content' },
        };
        if (submit)
          await admission.admit(actor.id, targetSaleId, target.id, command);
        return { target, command };
      }
      async function runNext() {
        const claim = await claimPlacementDraftSchedule(
          prisma,
          'fixture-worker',
          60_000,
        );
        if (!claim) throw new Error('Expected claimed placement operation');
        await worker.runClaim(claim);
        return claim;
      }

      const wake = jest.fn();
      const nativeProofRead = jest.fn();
      const connectedProofAccount = jest.fn();
      const nativePublication =
        new TelegramAdSalesPlacementNativePublicationService(
          prisma,
          authorization,
          access,
          {
            connectedAccount: connectedProofAccount,
            accountCredentials: () => ({}),
            mtprotoChannelReference: (row: { telegramChatId: string }) => ({
              telegramChatId: row.telegramChatId,
            }),
          } as never,
          { getNativeSchedulePublishedMessages: nativeProofRead } as never,
        );
      const HTTP = await Test.createTestingModule({
        controllers: [
          TelegramAdSalesPlacementDraftScheduleController,
          TelegramAdSalesNativePublicationController,
        ],
        providers: [
          {
            provide: TelegramAdSalesPlacementDraftScheduleAdmissionService,
            useValue: admission,
          },
          {
            provide: TelegramAdSalesPlacementNativePublicationService,
            useValue: nativePublication,
          },
          {
            provide: TelegramAdSalesPlacementDraftScheduleWorker,
            useValue: { wake },
          },
        ],
      })
        .overrideGuard(JwtAuthGuard)
        .useValue({
          canActivate: (context: ExecutionContext) => {
            context
              .switchToHttp()
              .getRequest<{ user: { sub: string } }>().user = { sub: actor.id };
            return true;
          },
        })
        .compile();
      app = HTTP.createNestApplication();
      app.useGlobalPipes(
        new ValidationPipe({
          whitelist: true,
          transform: true,
          forbidNonWhitelisted: true,
        }),
      );
      await app.init();
      const server = request(app.getHttpServer() as Server);
      const accepted = await admitNext(false);
      const endpoint = `/telegram-ad-sales/${sale.id}/placements/${accepted.target.id}/draft-schedule-operations`;
      process.env.AD_SALES_PLACEMENT_DRAFT_SCHEDULE_ENABLED = 'false';
      await server.post(endpoint).send(accepted.command).expect(503);
      expect(wake).not.toHaveBeenCalled();
      process.env.AD_SALES_PLACEMENT_DRAFT_SCHEDULE_ENABLED = 'true';
      await server
        .post(endpoint)
        .send({ ...accepted.command, expectedChannelId: '' })
        .expect(400);
      const reply = await server
        .post(endpoint)
        .send(accepted.command)
        .expect(202);
      expect(reply.body).toMatchObject({
        status: 'DRAFT',
        clientCommandId: accepted.command.clientCommandId,
      });
      expect(wake).toHaveBeenCalledTimes(1);
      const receiptUrl = `${endpoint}/${accepted.command.clientCommandId}`;
      const readbackBeforeExecution = await server.get(receiptUrl).expect(200);
      expect(readbackBeforeExecution.body as unknown).toEqual(
        reply.body as unknown,
      );
      const saleAfterAdmission = await prisma.telegramAdSale.findUniqueOrThrow({
        where: { id: sale.id },
      });
      expect((await runNext()).phase).toBe('DRAFT');
      const attached = await admission.get(
        actor.id,
        sale.id,
        accepted.target.id,
        accepted.command.clientCommandId,
      );
      expect(attached.status).toBe('SCHEDULE');
      expect(attached.managedPostId).toBeTruthy();
      const saleAfterAttachment = await prisma.telegramAdSale.findUniqueOrThrow(
        { where: { id: sale.id } },
      );
      expect((await runNext()).phase).toBe('SCHEDULE');
      const scheduled = await admission.get(
        actor.id,
        sale.id,
        accepted.target.id,
        accepted.command.clientCommandId,
      );
      expect(scheduled).toMatchObject({
        status: 'SCHEDULED',
        bookedAt: accepted.command.expectedBookedAt,
      });
      const scheduledPost = await db.telegramManagedPost.findUniqueOrThrow({
        where: { id: scheduled.managedPostId! },
      });
      expect(scheduledPost).toMatchObject({
        status: 'SCHEDULED',
        scheduledAt: accepted.target.scheduledAt,
        scheduleMode: 'LOCAL',
      });
      expect(scheduled.resultPostUpdatedAt).toBe(
        scheduledPost.updatedAt.toISOString(),
      );
      expect(
        (
          await db.telegramAdSalePlacement.findUniqueOrThrow({
            where: { id: accepted.target.id },
          })
        ).updatedAt.toISOString(),
      ).toBe(scheduled.resultPlacementUpdatedAt);
      expect(controlledSchedule).toHaveBeenCalledTimes(1);

      // A sale delete/cancel prepared before admission cannot silently remove
      // a newly accepted command after its worker has reached terminal state.
      for (const staleSaleVersion of [
        sale.updatedAt,
        saleAfterAdmission.updatedAt,
        saleAfterAttachment.updatedAt,
      ]) {
        await expect(
          prisma.$transaction(
            (tx) =>
              deleteAdSaleRecords(tx, {
                workspaceId: workspace.id,
                saleId: sale.id,
                managedPostIds: [],
                telegramPostIds: [],
                expectedSaleUpdatedAt: staleSaleVersion,
              }),
            { isolationLevel: 'Serializable' },
          ),
        ).rejects.toMatchObject({ status: 409 });
        await expect(
          prisma.$transaction(
            (tx) =>
              cancelAdSaleRecords(
                tx,
                workspace.id,
                sale.id,
                {},
                staleSaleVersion,
              ),
            { isolationLevel: 'Serializable' },
          ),
        ).rejects.toMatchObject({ status: 409 });
      }
      await expect(
        prisma.telegramManagedPost.findUnique({
          where: { id: scheduledPost.id },
        }),
      ).resolves.toMatchObject({
        status: 'SCHEDULED',
        scheduledAt: accepted.target.scheduledAt,
      });

      const contended = await admitNext();
      expect((await runNext()).phase).toBe('DRAFT');
      controlledSchedule.mockImplementationOnce(
        async (_actor, _channelId, postId, dto, _progress, checkpoints) => {
          const original = await prisma.telegramManagedPost.findUniqueOrThrow({
            where: { id: postId },
          });
          return persistLocalManagedPostSchedule(
            prisma,
            original,
            new Date(dto.scheduledAt),
            { sourceId: 'synthetic-bot', sourceType: 'BOT' },
            checkpoints?.beforeLocalPersist,
            checkpoints?.afterSchedulePersisted,
          );
        },
      );
      let finishHold!: () => void;
      let informLocked!: () => void;
      const hold = new Promise<void>((resolve) => {
        finishHold = resolve;
      });
      const locked = new Promise<void>((resolve) => {
        informLocked = resolve;
      });
      const locker = second.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "TelegramAdSalePlacement" WHERE id=${contended.target.id} FOR UPDATE`;
        informLocked();
        await hold;
      });
      await locked;
      try {
        expect((await runNext()).phase).toBe('SCHEDULE');
        await expect(
          admission.get(
            actor.id,
            sale.id,
            contended.target.id,
            contended.command.clientCommandId,
          ),
        ).resolves.toMatchObject({
          status: 'SCHEDULE',
          errorCode: 'TEMPORARY_FAILURE',
        });
      } finally {
        finishHold();
        await locker;
      }
      await second.$executeRaw`
        UPDATE "TelegramAdSalePlacementDraftScheduleOperation"
        SET "dueAt" = clock_timestamp() AT TIME ZONE 'UTC'
        WHERE "clientCommandId" = ${contended.command.clientCommandId}::uuid
      `;
      expect((await runNext()).phase).toBe('SCHEDULE');
      await expect(
        admission.get(
          actor.id,
          sale.id,
          contended.target.id,
          contended.command.clientCommandId,
        ),
      ).resolves.toMatchObject({ status: 'SCHEDULED' });

      const staleDraft = await admitNext();
      expect((await runNext()).phase).toBe('DRAFT');
      const staged = await admission.get(
        actor.id,
        sale.id,
        staleDraft.target.id,
        staleDraft.command.clientCommandId,
      );
      const existing = await db.telegramManagedPost.findUniqueOrThrow({
        where: { id: staged.managedPostId! },
      });
      await second.telegramManagedPost.update({
        where: { id: existing.id },
        data: { text: 'Changed content', updatedAt: existing.updatedAt },
      });
      expect((await runNext()).phase).toBe('SCHEDULE');
      const blocked = await admission.get(
        actor.id,
        sale.id,
        staleDraft.target.id,
        staleDraft.command.clientCommandId,
      );
      expect(blocked.status).toBe('VERIFY');
      expect(
        (
          await db.telegramAdSalePlacement.findUniqueOrThrow({
            where: { id: staleDraft.target.id },
          })
        ).status,
      ).toBe('RESERVED');
      expect(
        (
          await db.telegramManagedPost.findUniqueOrThrow({
            where: { id: existing.id },
          })
        ).status,
      ).toBe('DRAFT');
      expect(
        await claimPlacementDraftSchedule(prisma, 'fixture-worker', 60_000),
      ).toBeNull();
      const nativeChat = '-1001934826160';
      await db.telegramChannel.update({
        where: { id: channel.id },
        data: { telegramChatId: nativeChat },
      });
      const account = await db.telegramUserAccountIntegration.create({
        data: {
          workspaceId: workspace.id,
          label: 'Synthetic account',
          apiId: '1',
          apiHashEncrypted: 'fixture',
          apiHashIv: 'fixture',
          apiHashAuthTag: 'fixture',
          telegramUserId: '10101',
          status: 'connected',
        },
      });
      connectedProofAccount.mockResolvedValue(account);
      const rpcInvocations: string[] = [];
      const nativeSchedule =
        (betweenMutations: () => Promise<void>, acknowledge: boolean) =>
        async (
          _actor: string,
          _channelId: string,
          postId: string,
          dto: { scheduledAt: string },
          _progress: unknown,
          checkpoints?: ManagedPostScheduleCheckpoints,
        ) => {
          const post = await prisma.telegramManagedPost.findUniqueOrThrow({
            where: { id: postId },
          });
          const scheduledAt = new Date(dto.scheduledAt);
          const transport = managedPostScheduleAdmission(
            prisma,
            checkpoints,
          ).native(post, scheduledAt, account, { telegramChatId: nativeChat });
          if (!('beforeSend' in transport) || !transport.beforeSend)
            throw new Error('Expected native transport admission.');
          await transport.beforeSend({
            pts: 12,
            qts: 0,
            date: Math.floor(Date.now() / 1000),
            seq: 3,
          });
          await transport.beforeEachSend?.();
          rpcInvocations.push('first');
          await betweenMutations();
          await transport.beforeEachSend?.();
          rpcInvocations.push('second');
          if (acknowledge) {
            await prisma.$transaction(async (tx) => {
              const acknowledged = await tx.telegramManagedPost.update({
                where: { id: postId },
                data: {
                  status: 'SCHEDULED',
                  scheduleMode: 'TELEGRAM_NATIVE',
                  scheduledAt,
                  telegramRemoteStatus: 'SCHEDULED',
                  telegramScheduledMessageIds: [
                    String(810 + rpcInvocations.length),
                    String(811 + rpcInvocations.length),
                  ],
                  sourceType: 'MTPROTO',
                  sourceId: account.id,
                  nativeTelegramChatId: nativeChat,
                  nativeTelegramUserId: account.telegramUserId,
                },
              });
              await checkpoints?.beforeNativeAckRelease?.(tx, acknowledged);
              await releaseManagedPostSchedule(tx, postId);
              await checkpoints?.afterSchedulePersisted?.(tx);
            });
            throw new Error('simulated lost response after native ACK commit');
          }
          throw new Error('unexpected second mutation');
        };

      const closeBooking = await admitNext(true, new Date(Date.now() + 8_000));
      expect((await runNext()).phase).toBe('DRAFT');
      controlledSchedule.mockImplementationOnce(
        nativeSchedule(() => Promise.resolve(), true),
      );
      expect((await runNext()).phase).toBe('SCHEDULE');
      const retryLocal = await admission.get(
        actor.id,
        sale.id,
        closeBooking.target.id,
        closeBooking.command.clientCommandId,
      );
      expect(retryLocal.status).toBe('SCHEDULE');
      expect(rpcInvocations).toEqual([]);
      await expect(
        prisma.telegramManagedPostScheduleAdmission.findUnique({
          where: { postId: retryLocal.managedPostId! },
        }),
      ).resolves.toBeNull();
      expect((await runNext()).phase).toBe('SCHEDULE');
      await expect(
        admission.get(
          actor.id,
          sale.id,
          closeBooking.target.id,
          closeBooking.command.clientCommandId,
        ),
      ).resolves.toMatchObject({ status: 'SCHEDULED' });

      const native = await admitNext();
      expect((await runNext()).phase).toBe('DRAFT');
      controlledSchedule.mockImplementationOnce(
        nativeSchedule(() => Promise.resolve(), true),
      );
      expect((await runNext()).phase).toBe('SCHEDULE');
      const readback = await admission.get(
        actor.id,
        sale.id,
        native.target.id,
        native.command.clientCommandId,
      );
      expect(readback).toMatchObject({
        status: 'SCHEDULE',
        errorCode: 'SCHEDULE_ACK_READBACK',
      });
      await expect(
        prisma.telegramAdSalePlacementDraftScheduleOperation.findUnique({
          where: { id: readback.id },
        }),
      ).resolves.toMatchObject({
        nativeDispatchStartedAt: expect.any(Date) as Date,
        nativeUpdatesCheckpoint: {
          pts: 12,
          qts: 0,
          seq: 3,
          date: expect.any(Number) as number,
        },
      });
      const sendsBeforeRecovery = controlledSchedule.mock.calls.length;
      expect((await runNext()).phase).toBe('SCHEDULE');
      expect(controlledSchedule.mock.calls).toHaveLength(sendsBeforeRecovery);
      await expect(
        admission.get(
          actor.id,
          sale.id,
          native.target.id,
          native.command.clientCommandId,
        ),
      ).resolves.toMatchObject({ status: 'SCHEDULED' });

      // One protected LOCAL placement and one legacy neighbor: the last
      // LOCAL legacy transaction must atomically arm the same scheduled kind.
      const localMixedSale = await db.telegramAdSale.create({
        data: {
          workspaceId: workspace.id,
          advertiserName: 'Synthetic mixed LOCAL deal',
          settlementCurrency: 'PLN',
          status: 'RESERVED',
        },
      });
      const localProtected = await admitNext(
        true,
        new Date('2031-01-01T10:00:00Z'),
        localMixedSale.id,
      );
      const localLegacy = await admitNext(
        false,
        new Date('2031-01-01T12:00:00Z'),
        localMixedSale.id,
      );
      const legacyPost = await db.telegramManagedPost.create({
        data: {
          workspaceId: workspace.id,
          telegramChannelId: channel.id,
          assignedMemberId: member.id,
          title: 'Synthetic legacy neighbor',
          text: 'Fixture',
          status: 'DRAFT',
        },
      });
      await db.telegramAdSalePlacement.update({
        where: { id: localLegacy.target.id },
        data: { managedPostId: legacyPost.id },
      });
      expect((await runNext()).phase).toBe('DRAFT');
      expect((await runNext()).phase).toBe('SCHEDULE');
      expect(
        (
          await admission.get(
            actor.id,
            localMixedSale.id,
            localProtected.target.id,
            localProtected.command.clientCommandId,
          )
        ).status,
      ).toBe('SCHEDULED');
      const localConfirmationKey = {
        telegramAdSaleId_workspaceId_kind: {
          telegramAdSaleId: localMixedSale.id,
          workspaceId: workspace.id,
          kind: 'SCHEDULED' as const,
        },
      };
      expect(
        await prisma.telegramAdSaleNativePublicationNotification.findUnique({
          where: localConfirmationKey,
        }),
      ).toBeNull();
      const legacyLocalSchedule = jest.fn(
        async (
          _user: string,
          _channel: string,
          postId: string,
          dto: { scheduledAt: string },
          _progress: unknown,
          checkpoints?: ManagedPostScheduleCheckpoints,
        ) => {
          const post = await prisma.telegramManagedPost.findUniqueOrThrow({
            where: { id: postId },
          });
          return persistLocalManagedPostSchedule(
            prisma,
            post,
            new Date(dto.scheduledAt),
            { sourceId: 'synthetic-bot', sourceType: 'BOT' },
            checkpoints?.beforeLocalPersist,
            checkpoints?.afterSchedulePersisted,
          );
        },
      );
      await schedulePlacement(
        {
          ...scheduleOperations,
          getSaleDetails: async () =>
            (await prisma.telegramAdSale.findUniqueOrThrow({
              where: { id: localMixedSale.id },
              include: { placements: { include: { managedPost: true } } },
            })) as never,
          telegramManagedPostPublicationService: {
            scheduleManagedPost: legacyLocalSchedule,
          } as never,
        },
        actor.id,
        localMixedSale.id,
        localLegacy.target.id,
        {},
        { confirm: false },
      );
      expect(legacyLocalSchedule).toHaveBeenCalledTimes(1);
      expect(
        await prisma.telegramAdSaleNativePublicationNotification.findUnique({
          where: localConfirmationKey,
        }),
      ).toMatchObject({ kind: 'SCHEDULED', phase: 'PENDING' });
      expect(
        await readProtectedConfirmationActor(prisma, {
          saleId: localMixedSale.id,
          workspaceId: workspace.id,
        }),
      ).toBe(actor.id);

      // A legacy sibling can be returned to DRAFT while its old placement
      // projection still says SCHEDULED: never announce the whole sale.
      const legacyAccepted = await prisma.telegramManagedPost.findUniqueOrThrow(
        { where: { id: legacyPost.id } },
      );
      await prisma.telegramManagedPost.update({
        where: { id: legacyPost.id },
        data: { status: 'DRAFT', scheduledAt: null, scheduleMode: null },
      });
      expect(
        await skipIneligibleNativePublicationNotification(prisma, {
          saleId: localMixedSale.id,
          workspaceId: workspace.id,
          kind: 'SCHEDULED',
        }),
      ).toBe(true);
      expect(
        await prisma.telegramAdSaleNativePublicationNotification.findUnique({
          where: localConfirmationKey,
        }),
      ).toMatchObject({ phase: 'SKIPPED', outcome: 'INELIGIBLE' });
      expect(
        await enqueueNativePublicationNotification(
          prisma,
          workspace.id,
          localMixedSale.id,
          'SCHEDULED',
        ),
      ).toBe(false);
      await prisma.telegramManagedPost.update({
        where: { id: legacyPost.id },
        data: {
          status: legacyAccepted.status,
          scheduledAt: legacyAccepted.scheduledAt,
          scheduleMode: legacyAccepted.scheduleMode,
        },
      });
      expect(
        await enqueueNativePublicationNotification(
          prisma,
          workspace.id,
          localMixedSale.id,
          'SCHEDULED',
        ),
      ).toBe(true);

      const proofBookedAt = new Date(Date.now() + 14_000);
      const proofSale = await db.telegramAdSale.create({
        data: {
          workspaceId: workspace.id,
          advertiserName: 'Synthetic proof deal',
          settlementCurrency: 'PLN',
          status: 'RESERVED',
          createdByUserId: actor.id,
        },
      });
      const proofTarget = await admitNext(true, proofBookedAt, proofSale.id);
      expect((await runNext()).phase).toBe('DRAFT');
      controlledSchedule.mockImplementationOnce(
        nativeSchedule(() => Promise.resolve(), true),
      );
      expect((await runNext()).phase).toBe('SCHEDULE');
      expect((await runNext()).phase).toBe('SCHEDULE');
      const proofReceipt = await admission.get(
        actor.id,
        proofSale.id,
        proofTarget.target.id,
        proofTarget.command.clientCommandId,
      );
      expect(proofReceipt.status).toBe('SCHEDULED');
      expect(
        await prisma.telegramAdSaleNativePublicationNotification.findUnique({
          where: {
            telegramAdSaleId_workspaceId_kind: {
              telegramAdSaleId: proofSale.id,
              workspaceId: workspace.id,
              kind: 'SCHEDULED',
            },
          },
        }),
      ).toMatchObject({ phase: 'PENDING', kind: 'SCHEDULED' });
      await expect(
        prisma.telegramAdSalePlacementNativeScheduleAck.findUnique({
          where: { operationId: proofReceipt.id },
        }),
      ).resolves.toMatchObject({
        publicationCheckDueAt: new Date(proofBookedAt.getTime() + 5000),
        publicationCheckAttempts: 0,
        publicationCheckOwner: null,
      });
      const proofUrl = `/telegram-ad-sales/${proofSale.id}/placements/${proofTarget.target.id}/draft-schedule-operations/${proofTarget.command.clientCommandId}/publication-check`;
      await server.post(proofUrl).expect(409);
      expect(nativeProofRead).not.toHaveBeenCalled();

      const soon = new Date(proofBookedAt.getTime() + 1_500);
      const published = await admitNext(true, soon);
      expect((await runNext()).phase).toBe('DRAFT');
      controlledSchedule.mockImplementationOnce(
        nativeSchedule(() => Promise.resolve(), true),
      );
      expect((await runNext()).phase).toBe('SCHEDULE');
      const interrupted = await admission.get(
        actor.id,
        sale.id,
        published.target.id,
        published.command.clientCommandId,
      );
      expect(interrupted.errorCode).toBe('SCHEDULE_ACK_READBACK');
      expect(
        await prisma.telegramAdSalePlacementNativeScheduleAck.findUnique({
          where: { operationId: interrupted.id },
        }),
      ).toMatchObject({
        bookedAt: soon,
        managedPostId: interrupted.managedPostId,
      });
      await new Promise((resolve) =>
        setTimeout(resolve, Math.max(0, soon.getTime() - Date.now() + 5)),
      );
      const exactDeleteTransport = jest.fn(
        async (
          _workspace: string,
          _channel: unknown,
          _sourceId: string,
          _ids: string[],
          fence?: {
            telegramUserId: string;
            beforeMutation: (tx: Prisma.TransactionClient) => Promise<unknown>;
          },
        ) => {
          expect(fence?.telegramUserId).toBe(account.telegramUserId);
          if (fence)
            await prisma.$transaction((tx) => fence.beforeMutation(tx));
        },
      );
      const exactDeletion = {
        prisma,
        deletePlacementMessagesWithMtproto: exactDeleteTransport,
        getSaleDetails: jest.fn().mockResolvedValue(sale),
        notifyAdDeletionDueWorkChanged: jest.fn(),
        reconcilePlacementMetrics: jest.fn().mockResolvedValue({
          actualViews24h: null,
          actualViews48h: null,
          actualViewsFinal: null,
          actualReactionsFinal: null,
          actualCpm: null,
        }),
        sourceAccessService: {
          sourcesForChannel: () =>
            Promise.resolve([
              {
                sourceType: 'MTPROTO',
                sourceId: account.id,
                permissions: { canDeleteMessages: true },
              },
            ]),
        } as never,
        telegramBotApiClient: {} as never,
        telegramChannelAccessService: {} as never,
      };
      await expect(
        deletePublishedPlacement(
          exactDeletion,
          workspace.id,
          proofTarget.target.id,
        ),
      ).rejects.toMatchObject({ status: 409 });
      expect(exactDeleteTransport).not.toHaveBeenCalled();

      nativeProofRead.mockResolvedValueOnce(null);
      await server.post(proofUrl).expect(409);
      await expect(
        prisma.telegramAdSalePlacement.findUnique({
          where: { id: proofTarget.target.id },
        }),
      ).resolves.toMatchObject({
        status: 'SCHEDULED',
        publishedAt: null,
        plannedDeleteAt: null,
      });
      const factualPublicationAt = new Date(
        Math.floor(proofBookedAt.getTime() / 1000) * 1000 + 1000,
      );
      const factualIds = ['7823', '7824'];
      const exactMessages = factualIds.map((id, index) => ({
        id,
        date: new Date(
          factualPublicationAt.getTime() - (index === 0 ? 1000 : 0),
        ).toISOString(),
        text: index === 0 ? 'Fixture' : 'content',
        hasMedia: false,
        html: '',
        groupedId: null,
        mediaKind: null,
        isScheduled: false,
      }));
      const duplicateChannel = await prisma.telegramChannel.create({
        data: {
          workspaceId: workspace.id,
          title: 'Duplicate canonical chat',
          telegramChatId: nativeChat.slice(4),
        },
      });
      const earlyAlias = await prisma.telegramManagedPost.create({
        data: {
          workspaceId: workspace.id,
          telegramChannelId: duplicateChannel.id,
          title: 'Alias before proof',
          assignedMemberId: member.id,
          status: 'PUBLISHED',
          telegramRemoteStatus: 'PUBLISHED',
          telegramIdVerificationStatus: 'VERIFIED',
          telegramMessageIds: [factualIds[0]],
          publishedAt: factualPublicationAt,
        },
      });
      nativeProofRead.mockResolvedValueOnce(exactMessages);
      await server.post(proofUrl).expect(409);
      await expect(
        prisma.telegramAdSalePlacement.findUnique({
          where: { id: proofTarget.target.id },
        }),
      ).resolves.toMatchObject({ status: 'SCHEDULED', publishedAt: null });
      await prisma.telegramManagedPost.delete({ where: { id: earlyAlias.id } });
      const rawAlias = await prisma.telegramPost.create({
        data: {
          workspaceId: workspace.id,
          telegramChannelId: duplicateChannel.id,
          telegramMessageId: factualIds[0],
          postDate: factualPublicationAt,
        },
      });
      const rawTarget = await admitNext(false);
      await prisma.telegramAdSalePlacement.update({
        where: { id: rawTarget.target.id },
        data: {
          telegramChannelId: duplicateChannel.id,
          telegramPostId: rawAlias.id,
          status: 'PUBLISHED',
          publishedAt: factualPublicationAt,
        },
      });
      nativeProofRead.mockResolvedValueOnce(exactMessages);
      await server.post(proofUrl).expect(409);
      await prisma.telegramAdSalePlacement.delete({
        where: { id: rawTarget.target.id },
      });
      await prisma.telegramPost.delete({ where: { id: rawAlias.id } });

      // Keep the synthetic queue deterministic; other fixture bookings are not
      // the operation under test. No remote calls are needed to drain them.
      await prisma.telegramAdSalePlacementNativeScheduleAck.updateMany({
        where: {
          workspaceId: workspace.id,
          operationId: { not: proofReceipt.id },
        },
        data: { publicationCheckDueAt: null, publicationCheckOwner: null },
      });
      await prisma.telegramAdSalePlacementNativeScheduleAck.update({
        where: { operationId: proofReceipt.id },
        data: { publicationCheckDueAt: proofBookedAt },
      });
      const manualLease = await prisma.$transaction((tx) =>
        claimManualPublicationRead(tx, proofReceipt.id, workspace.id),
      );
      expect(await claimNativePublicationDue(prisma, 'due-fixture')).toBeNull();
      await server.post(proofUrl).expect(409);
      await releaseManualPublicationRead(prisma, manualLease);
      const due = await claimNativePublicationDue(prisma, 'due-fixture');
      expect(due).toMatchObject({
        operationId: proofReceipt.id,
        publicationCheckAttempts: 1,
      });
      expect(
        await claimNativePublicationDue(
          second as unknown as PrismaService,
          'contender',
        ),
      ).toBeNull();
      await server.post(proofUrl).expect(409);
      let shuttingDown = false;
      nativeProofRead.mockImplementationOnce(() => {
        shuttingDown = true;
        return Promise.resolve(exactMessages);
      });
      await expect(
        nativePublication.verifyDue(due!, () => shuttingDown),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        prisma.telegramAdSalePlacementNativeScheduleAck.findUnique({
          where: { operationId: proofReceipt.id },
        }),
      ).resolves.toMatchObject({
        publicationVerifiedAt: null,
        publishedMessageIds: [],
      });
      await prisma.$transaction((tx) =>
        settleNativePublicationDueFailure(tx, due!),
      );
      await expect(
        prisma.$transaction((tx) => assertLiveNativePublicationDue(tx, due!)),
      ).rejects.toThrow('no longer live');
      await prisma.telegramAdSalePlacementNativeScheduleAck.update({
        where: { operationId: proofReceipt.id },
        data: { publicationCheckDueAt: proofBookedAt },
      });
      const lastDue = await claimNativePublicationDue(prisma, 'due-fixture');
      expect(lastDue).toMatchObject({
        operationId: proofReceipt.id,
        publicationCheckAttempts: 2,
      });
      nativeProofRead.mockResolvedValueOnce(exactMessages);
      await expect(
        nativePublication.verifyDue(lastDue!, () => false),
      ).resolves.toMatchObject({ messageIds: factualIds });
      await expect(
        prisma.telegramAdSaleNativePublicationNotification.findUnique({
          where: {
            telegramAdSaleId_workspaceId_kind: {
              telegramAdSaleId: proofSale.id,
              workspaceId: workspace.id,
              kind: 'PUBLISHED',
            },
          },
        }),
      ).resolves.toMatchObject({
        phase: 'PENDING',
        dueAt: expect.any(Date) as Date,
        attemptId: null,
      });
      const positive = await server
        .post(
          `/telegram-ad-sales/${proofSale.id}/placements/${proofTarget.target.id}/native-publication/check`,
        )
        .expect(200);
      expect(positive.body).toMatchObject({
        operationId: proofReceipt.id,
        managedPostId: proofReceipt.managedPostId,
        publishedAt: factualPublicationAt.toISOString(),
        messageIds: factualIds,
      });
      await expect(
        prisma.telegramManagedPost.findUnique({
          where: { id: proofReceipt.managedPostId! },
        }),
      ).resolves.toMatchObject({
        nativeScheduleLineageRequired: true,
        status: 'PUBLISHED',
        telegramMessageIds: factualIds,
        telegramScheduledMessageIds: [],
        publishedAt: factualPublicationAt,
      });
      await expect(
        prisma.telegramAdSalePlacement.findUnique({
          where: { id: proofTarget.target.id },
        }),
      ).resolves.toMatchObject({
        status: 'PUBLISHED',
        publishedAt: factualPublicationAt,
      });
      await expect(
        prisma.telegramAdSalePlacementNativeScheduleAck.findUnique({
          where: { operationId: proofReceipt.id },
        }),
      ).resolves.toMatchObject({
        publishedMessageIds: factualIds,
        publishedAt: factualPublicationAt,
        publicationVerifiedAt: expect.any(Date) as Date,
        publicationCheckAttempts: 2,
        publicationCheckDueAt: null,
        publicationCheckOwner: null,
      });
      await expect(
        prisma.telegramAdSalePlacement.findUnique({
          where: { id: proofTarget.target.id },
        }),
      ).resolves.toMatchObject({
        plannedDeleteAt: new Date(
          factualPublicationAt.getTime() + 24 * 3_600_000,
        ),
      });
      const alias = await prisma.telegramManagedPost.create({
        data: {
          workspaceId: workspace.id,
          telegramChannelId: duplicateChannel.id,
          title: 'Unrelated managed record',
          assignedMemberId: member.id,
          text: 'Fixture alias',
          status: 'PUBLISHED',
          telegramRemoteStatus: 'PUBLISHED',
          telegramIdVerificationStatus: 'VERIFIED',
          telegramMessageIds: [factualIds[0]],
          publishedAt: factualPublicationAt,
        },
      });
      const aliasDeletion = new TelegramManagedPostRemoteDeletionService(
        prisma,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );
      await expect(
        aliasDeletion.deletePublishedManagedPosts({
          workspaceId: workspace.id,
          managedPostIds: [alias.id],
        }),
      ).resolves.toMatchObject({
        deleted: 0,
        results: [
          { postId: alias.id, success: false, verificationRequired: true },
        ],
      });

      await prisma.telegramManagedPost.update({
        where: { id: proofReceipt.managedPostId! },
        data: { telegramMessageIds: ['9823'] },
      });
      await expect(
        deletePublishedPlacement(
          exactDeletion,
          workspace.id,
          proofTarget.target.id,
        ),
      ).rejects.toMatchObject({ status: 409 });
      expect(exactDeleteTransport).not.toHaveBeenCalled();
      await prisma.telegramManagedPost.update({
        where: { id: proofReceipt.managedPostId! },
        data: { telegramMessageIds: factualIds },
      });
      // The actual RPC wrapper must recheck the same credential snapshot
      // immediately before deletion, even if the replacement keeps updatedAt.
      const connected = await prisma.telegramUserAccountIntegration.update({
        where: { id: account.id },
        data: {
          sessionEncrypted: 'fixture-session',
          sessionIv: 'fixture',
          sessionAuthTag: 'fixture',
        },
      });
      const actualDeletionRpc = jest.fn();
      await expect(
        deletePlacementMessagesWithMtproto(
          {
            prisma,
            encryptionService: { decrypt: () => 'fixture' } as never,
            mtprotoClient: {
              deletePublishedMessages: async (params: {
                beforeMutation?: () => Promise<void>;
              }) => {
                await second.telegramUserAccountIntegration.update({
                  where: { id: connected.id },
                  data: {
                    sessionEncrypted: 'rotated-fixture-session',
                    updatedAt: connected.updatedAt,
                  },
                });
                await params.beforeMutation?.();
                actualDeletionRpc();
              },
            } as never,
          },
          workspace.id,
          {
            telegramChatId: nativeChat,
            username: null,
            telegramAccessHash: null,
          },
          connected.id,
          factualIds,
          {
            telegramUserId: connected.telegramUserId!,
            beforeMutation: (tx) =>
              tx.telegramAdSalePlacement.findUniqueOrThrow({
                where: { id: proofTarget.target.id },
                select: {
                  managedPostId: true,
                  telegramChannelId: true,
                  scheduledAt: true,
                },
              }),
          },
        ),
      ).rejects.toMatchObject({ status: 409 });
      expect(actualDeletionRpc).not.toHaveBeenCalled();
      await prisma.telegramUserAccountIntegration.update({
        where: { id: account.id },
        data: {
          sessionEncrypted: account.sessionEncrypted,
          sessionIv: account.sessionIv,
          sessionAuthTag: account.sessionAuthTag,
          updatedAt: account.updatedAt,
        },
      });

      exactDeleteTransport.mockImplementationOnce(
        async (_workspace, _channel, _sourceId, _ids, fence) => {
          if (fence)
            await prisma.$transaction((tx) => fence.beforeMutation(tx));
          await second.telegramAdSalePlacement.update({
            where: { id: proofTarget.target.id },
            data: { status: 'COMPLETED', completedAt: factualPublicationAt },
          });
        },
      );
      await expect(
        deletePublishedPlacement(
          exactDeletion,
          workspace.id,
          proofTarget.target.id,
        ),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        prisma.telegramAdSalePlacement.findUnique({
          where: { id: proofTarget.target.id },
        }),
      ).resolves.toMatchObject({
        status: 'COMPLETED',
        completedAt: factualPublicationAt,
        deletedAt: null,
      });
      await expect(
        prisma.telegramManagedPost.findUnique({
          where: { id: proofReceipt.managedPostId! },
        }),
      ).resolves.toMatchObject({
        telegramRemoteStatus: 'PUBLISHED',
        telegramMessageIds: factualIds,
      });
      await prisma.telegramAdSalePlacement.update({
        where: { id: proofTarget.target.id },
        data: { status: 'PUBLISHED', completedAt: null },
      });
      exactDeleteTransport.mockClear();

      await deletePublishedPlacement(
        exactDeletion,
        workspace.id,
        proofTarget.target.id,
      );
      expect(exactDeleteTransport).toHaveBeenCalledTimes(1);
      expect(exactDeleteTransport.mock.calls[0][3]).toEqual(factualIds);
      await expect(
        prisma.telegramAdSalePlacement.findUnique({
          where: { id: proofTarget.target.id },
        }),
      ).resolves.toMatchObject({ status: 'COMPLETED' });
      const readCount = nativeProofRead.mock.calls.length;
      await server.post(proofUrl).expect(200);
      expect(nativeProofRead.mock.calls).toHaveLength(readCount);

      const raw = await prisma.telegramPost.create({
        data: {
          workspaceId: workspace.id,
          telegramChannelId: channel.id,
          telegramMessageId: '9814',
          postDate: soon,
        },
      });
      await prisma.telegramManagedPost.update({
        where: { id: interrupted.managedPostId! },
        data: {
          status: 'PUBLISHED',
          telegramRemoteStatus: 'PUBLISHED',
          telegramIdVerificationStatus: 'VERIFIED',
          telegramPostId: raw.id,
          telegramMessageIds: [raw.telegramMessageId],
          telegramScheduledMessageIds: [],
          scheduledAt: null,
          publishedAt: soon,
        },
      });
      const callsBeforePublished = controlledSchedule.mock.calls.length;
      expect((await runNext()).phase).toBe('SCHEDULE');
      expect(controlledSchedule.mock.calls).toHaveLength(callsBeforePublished);
      await expect(
        admission.get(
          actor.id,
          sale.id,
          published.target.id,
          published.command.clientCommandId,
        ),
      ).resolves.toMatchObject({ status: 'VERIFY' });
      await expect(
        admission.check(
          actor.id,
          sale.id,
          published.target.id,
          published.command.clientCommandId,
        ),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        prisma.telegramAdSalePlacement.findUnique({
          where: { id: published.target.id },
        }),
      ).resolves.toMatchObject({
        status: 'RESERVED',
        publishedAt: null,
        plannedDeleteAt: null,
        scheduledManagedAt: null,
        telegramPostId: null,
      });
      expect(controlledSchedule.mock.calls).toHaveLength(callsBeforePublished);

      const placed = await prisma.telegramAdSalePlacement.findUniqueOrThrow({
        where: { id: published.target.id },
      });
      const notifyAdDeletionDueWorkChanged = jest.fn();
      const getSale = jest.fn();
      await expect(
        reconcilePublishedPlacement(
          {
            prisma,
            workspace: () => Promise.resolve(workspace.id),
            getSale,
            notifyAdDeletionDueWorkChanged,
          },
          actor.id,
          sale.id,
          placed.id,
        ),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        reconcileAdSalePlacementProjection(prisma, placed),
      ).resolves.toBe(false);

      const deleteMtproto = jest.fn();
      const deleteBot = jest.fn();
      const deletion = {
        prisma,
        workspace: () => Promise.resolve(workspace.id),
        getSale,
        ensurePlacementBelongsToSale: () =>
          Promise.resolve({
            ...placed,
            managedPost: { status: 'PUBLISHED' as const, scheduledAt: null, scheduleMode: null, sourceType: null, sourceId: null, updatedAt: new Date() },
          }),
        notifyAdDeletionDueWorkChanged,
        deletePublishedPlacement: (scope: string, placementId: string) =>
          deletePublishedPlacement(
            {
              prisma,
              deletePlacementMessagesWithMtproto: deleteMtproto,
              telegramBotApiClient: { deleteMessage: deleteBot } as never,
              getSaleDetails: jest.fn(),
              notifyAdDeletionDueWorkChanged,
              reconcilePlacementMetrics: jest.fn(),
              sourceAccessService: {} as never,
              telegramChannelAccessService: {} as never,
            },
            scope,
            placementId,
          ),
      };
      await expect(
        retryDeletion(deletion, actor.id, sale.id, placed.id, {}),
      ).rejects.toMatchObject({ status: 409 });
      expect(deleteMtproto).not.toHaveBeenCalled();
      expect(deleteBot).not.toHaveBeenCalled();
      expect(notifyAdDeletionDueWorkChanged).not.toHaveBeenCalled();
      await expect(
        prisma.telegramAdSalePlacement.findUnique({
          where: { id: placed.id },
        }),
      ).resolves.toEqual(placed);
      const managedDeletion = new TelegramManagedPostRemoteDeletionService(
        prisma,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );
      await expect(
        managedDeletion.deletePublishedManagedPosts({
          workspaceId: workspace.id,
          managedPostIds: [interrupted.managedPostId!],
        }),
      ).resolves.toMatchObject({
        deleted: 0,
        results: [
          {
            postId: interrupted.managedPostId,
            success: false,
            verificationRequired: true,
          },
        ],
      });

      const cancelRemote = jest.fn();
      await expect(
        deleteSale(
          {
            ...deletion,
            getSaleDetails: jest.fn().mockResolvedValue(sale),
            invalidateAvailabilityCache: jest.fn(),
            recalculateAdvertiserStats: jest.fn(),
            telegramManagedPostPublicationService: {
              cancelScheduledManagedPost: cancelRemote,
            } as never,
          },
          actor.id,
          sale.id,
        ),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        prisma.$transaction((tx) =>
          deleteAdSaleRecords(tx, {
            workspaceId: workspace.id,
            saleId: sale.id,
            managedPostIds: [interrupted.managedPostId!],
            telegramPostIds: [raw.id],
          }),
        ),
      ).rejects.toMatchObject({ status: 409 });
      expect(cancelRemote).not.toHaveBeenCalled();
      expect(deleteMtproto).not.toHaveBeenCalled();
      expect(deleteBot).not.toHaveBeenCalled();
      await expect(
        prisma.telegramAdSale.findUnique({ where: { id: sale.id } }),
      ).resolves.toMatchObject({
        id: sale.id,
        status: sale.status,
      });

      const rotated = await admitNext();
      expect((await runNext()).phase).toBe('DRAFT');
      controlledSchedule.mockImplementationOnce(
        nativeSchedule(async () => {
          await second.telegramUserAccountIntegration.update({
            where: { id: account.id },
            data: {
              apiHashEncrypted: 'rotated-fixture',
              updatedAt: account.updatedAt,
            },
          });
        }, false),
      );
      expect((await runNext()).phase).toBe('SCHEDULE');
      const uncertain = await admission.get(
        actor.id,
        sale.id,
        rotated.target.id,
        rotated.command.clientCommandId,
      );
      expect(uncertain.status).toBe('VERIFY');
      expect(rpcInvocations).toEqual([
        'first',
        'second',
        'first',
        'second',
        'first',
        'second',
        'first',
      ]);
      expect(
        await db.telegramManagedPostScheduleAdmission.findUnique({
          where: { postId: uncertain.managedPostId! },
        }),
      ).not.toBeNull();
      const scheduledCalls = controlledSchedule.mock.calls.length;
      await expect(
        admission.check(
          actor.id,
          sale.id,
          rotated.target.id,
          rotated.command.clientCommandId,
        ),
      ).rejects.toMatchObject({ status: 409 });
      expect(controlledSchedule.mock.calls).toHaveLength(scheduledCalls);
      const independentlyObservedIds = [String(810 + rpcInvocations.length)];
      const currentAccount =
        await prisma.telegramUserAccountIntegration.findUniqueOrThrow({
          where: { id: account.id },
        });
      const reconciliation =
        new TelegramManagedPostInitialNativeReconciliationService(
          prisma,
          {
            connectedAccount: () => Promise.resolve(currentAccount),
            accountCredentials: () => ({}),
            mtprotoChannelReference: () => ({ telegramChatId: nativeChat }),
          } as never,
          {
            getScheduledHistory: () =>
              Promise.resolve([
                {
                  id: independentlyObservedIds[0],
                  text: rotated.command.draft.text,
                  date: new Date(
                    Math.floor(rotated.target.scheduledAt.getTime() / 1000) *
                      1000,
                  ).toISOString(),
                  hasMedia: false,
                },
              ]),
          } as never,
        );
      await reconciliation.reconcile({
        workspaceId: workspace.id,
        channelId: channel.id,
        postId: uncertain.managedPostId!,
        scheduledMessageIds: independentlyObservedIds,
      });
      await expect(
        prisma.telegramAdSalePlacementNativeScheduleAck.findUnique({
          where: { operationId: uncertain.id },
        }),
      ).resolves.toMatchObject({
        scheduledMessageIds: independentlyObservedIds,
      });
      const verifyUrl = `/telegram-ad-sales/${sale.id}/placements/${rotated.target.id}/draft-schedule-operations/${rotated.command.clientCommandId}/check`;
      process.env.AD_SALES_PLACEMENT_DRAFT_SCHEDULE_ENABLED = 'false';
      const verified = await server.post(verifyUrl).expect(200);
      expect(verified.body).toMatchObject({ status: 'SCHEDULED' });
      expect(controlledSchedule.mock.calls).toHaveLength(scheduledCalls);
      expect(
        await claimPlacementDraftSchedule(prisma, 'fixture-worker', 60_000),
      ).toBeNull();
      // Emulate a compatible retired writer that projected after the migration
      // without the new wake field; rearm only current accepted evidence.
      await prisma.telegramAdSalePlacementNativeScheduleAck.update({
        where: { operationId: readback.id },
        data: { publicationCheckDueAt: null },
      });
      expect(
        await recoverUnarmedNativePublicationDue(prisma),
      ).toBeGreaterThanOrEqual(1);
      await expect(
        prisma.telegramAdSalePlacementNativeScheduleAck.findUnique({
          where: { operationId: readback.id },
        }),
      ).resolves.toMatchObject({
        publicationCheckDueAt: expect.any(Date) as Date,
        publicationCheckAttempts: 0,
      });
      expect(await recoverUnarmedNativePublicationDue(prisma)).toBe(0);
      // An exhausted second attempt left by a crashed worker is drained
      // without granting a third remote read; use a copied synthetic receipt.
      const exhaustedBookedAt = new Date(Date.now() - 3000);
      const sourceOperation =
        await prisma.telegramAdSalePlacementDraftScheduleOperation.findUniqueOrThrow(
          {
            where: { id: readback.id },
          },
        );
      const sourceAck =
        await prisma.telegramAdSalePlacementNativeScheduleAck.findUniqueOrThrow(
          {
            where: { operationId: readback.id },
          },
        );
      const exhaustedId = randomUUID();
      await prisma.telegramAdSalePlacementDraftScheduleOperation.create({
        data: {
          ...sourceOperation,
          id: exhaustedId,
          clientCommandId: randomUUID(),
          bookedAt: exhaustedBookedAt,
          draft: Prisma.DbNull,
          nativeUpdatesCheckpoint:
            sourceOperation.nativeUpdatesCheckpoint as Prisma.InputJsonValue,
        },
      });
      await prisma.telegramAdSalePlacementNativeScheduleAck.create({
        data: {
          ...sourceAck,
          operationId: exhaustedId,
          bookedAt: exhaustedBookedAt,
          publicationCheckAttempts: 2,
          publicationCheckDueAt: exhaustedBookedAt,
          publicationCheckOwner: 'crashed-final-attempt',
        },
      });
      expect(
        await claimNativePublicationDue(prisma, 'replacement-worker'),
      ).toBeNull();
      await expect(
        prisma.telegramAdSalePlacementNativeScheduleAck.findUnique({
          where: { operationId: exhaustedId },
        }),
      ).resolves.toMatchObject({
        publicationCheckAttempts: 2,
        publicationCheckOwner: null,
        publicationCheckDueAt: null,
      });
      worker.onApplicationShutdown();
    } finally {
      if (initialFlag === undefined)
        delete process.env.AD_SALES_PLACEMENT_DRAFT_SCHEDULE_ENABLED;
      else process.env.AD_SALES_PLACEMENT_DRAFT_SCHEDULE_ENABLED = initialFlag;
      await app?.close();
      await db.telegramManagedPostScheduleAdmission.deleteMany({
        where: { workspaceId: workspace.id },
      });
      await db.workspace.delete({ where: { id: workspace.id } });
      await db.user.delete({ where: { id: actor.id } });
    }
  }, 35_000);
});
