import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  NotFoundException,
  ValidationPipe,
  type ExecutionContext,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '@prisma/client';
import type { MutualPromotionActivationReceipt } from '@telegram-system/shared';
import request from 'supertest';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { RequestContextService } from '../../../common/request-context/request-context.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { MutualPromotionActivationService } from './mutual-promotion-activation.service';
import { MutualPromotionActivationReceiptsService } from './mutual-promotion-activation-receipts.service';
import { MutualPromotionActivationReceiptsController } from './mutual-promotion-activation-receipts.controller';
import { MutualPromotionValidationService } from './mutual-promotion-validation.service';
import type { TelegramManagedPostPublicationService } from '../../telegram/telegram-channels/telegram-managed-post-publication.service';
import type { ManagedPostScheduleCheckpoints } from '../../telegram/telegram-channels/telegram-managed-post-schedule-admission';

const databaseUrl = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = databaseUrl ? describe : describe.skip;

integration(
  'Folder VP activation receipts and preparation on PostgreSQL',
  () => {
    let db: PrismaClient;
    let second: PrismaClient;
    let workspaceId: string;
    let foreignWorkspaceId: string;
    let actorId: string;
    let teammateId: string;
    let channelId: string;
    let inviteLinkId: string;
    const nativePublish = jest.fn<
      ReturnType<TelegramManagedPostPublicationService['publishManagedPost']>,
      Parameters<TelegramManagedPostPublicationService['publishManagedPost']>
    >();
    const sendScheduledOnce = jest.fn().mockResolvedValue(undefined);
    const publication = {
      publishManagedPost: nativePublish,
      scheduleManagedPostNatively: jest.fn(),
    };

    beforeAll(() => {
      const url = new URL(databaseUrl!);
      if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
        throw new Error(
          'Folder activation tests require isolated localhost PostgreSQL',
        );
      db = new PrismaClient({
        adapter: new PrismaPg({ connectionString: url.toString() }),
      });
      second = new PrismaClient({
        adapter: new PrismaPg({ connectionString: url.toString() }),
      });
    });

    beforeEach(async () => {
      jest.clearAllMocks();
      const [workspace, foreign, actor, teammate] = await Promise.all([
        db.workspace.create({ data: { name: 'Folder VP activation fixture' } }),
        db.workspace.create({ data: { name: 'Other Folder VP workspace' } }),
        db.user.create({
          data: {
            email: randomUUID() + '@example.invalid',
            name: 'Creator',
            passwordHash: 'unusable-fixture',
          },
        }),
        db.user.create({
          data: {
            email: randomUUID() + '@example.invalid',
            name: 'Teammate',
            passwordHash: 'unusable-fixture',
          },
        }),
      ]);
      workspaceId = workspace.id;
      foreignWorkspaceId = foreign.id;
      actorId = actor.id;
      teammateId = teammate.id;
      await db.workspaceMember.createMany({
        data: [actorId, teammateId].map((userId) => ({
          workspaceId,
          userId,
          role: 'admin',
        })),
      });
      const channel = await db.telegramChannel.create({
        data: {
          workspaceId,
          title: 'Fixture publisher',
          autoSyncEnabled: false,
          currentSubscribersCount: 100,
        },
      });
      channelId = channel.id;
      const account = await db.telegramUserAccountIntegration.create({
        data: {
          workspaceId,
          label: 'Fixture account',
          apiId: '1',
          apiHashEncrypted: 'fixture',
          apiHashIv: 'fixture',
          apiHashAuthTag: 'fixture',
        },
      });
      await db.telegramChannelAdminLink.create({
        data: {
          workspaceId,
          telegramChannelId: channelId,
          telegramUserAccountIntegrationId: account.id,
        },
      });
      inviteLinkId = (
        await db.telegramInviteLink.create({
          data: {
            workspaceId,
            telegramChannelId: channelId,
            name: 'Fixture invite',
            url: 'https://example.invalid/' + randomUUID(),
          },
        })
      ).id;
    });

    afterEach(async () => {
      await db.telegramManagedPostScheduleAdmission.deleteMany({
        where: { workspaceId },
      });
      await db.mutualPromotionFolder.deleteMany({ where: { workspaceId } });
      await db.telegramManagedPost.deleteMany({ where: { workspaceId } });
      await db.workspace.deleteMany({
        where: { id: { in: [workspaceId, foreignWorkspaceId] } },
      });
      await db.user.deleteMany({
        where: { id: { in: [actorId, teammateId] } },
      });
    });

    afterAll(async () => {
      await Promise.all([db?.$disconnect(), second?.$disconnect()]);
    });

    function workspace(client: PrismaClient, selected = workspaceId) {
      return new WorkspaceService(
        client as never,
        new RequestContextService(),
        { headers: { 'x-workspace-id': selected } } as never,
      );
    }

    function activation(client: PrismaClient, selected = workspaceId) {
      return new MutualPromotionActivationService(
        client as never,
        workspace(client, selected),
        new MutualPromotionValidationService(client as never),
        {} as never,
        publication as never,
        { sendScheduledOnce } as never,
      );
    }

    function receipts(client: PrismaClient, selected = workspaceId) {
      return new MutualPromotionActivationReceiptsService(
        client as never,
        workspace(client, selected),
      );
    }

    async function createFolder(
      options: { posts?: number; paid?: boolean; allLocal?: boolean } = {},
    ) {
      const startsAt = new Date(
        Date.now() + (options.paid ? -60_000 : 86_400_000),
      );
      const endsAt = new Date(Date.now() + 172_800_000);
      const folder = await db.mutualPromotionFolder.create({
        data: {
          workspaceId,
          title: 'Fixture folder ' + randomUUID(),
          createdByUserId: actorId,
          startsAt,
          endsAt,
          participants: {
            create: {
              workspaceId,
              telegramChannelId: channelId,
              inviteLinkId,
              role: options.paid ? 'PAID' : 'PUBLISHER',
              inviteLinkMode: 'REUSABLE',
            },
          },
          posts: {
            create: Array.from(
              { length: options.posts ?? (options.paid ? 0 : 5) },
              (_, position) => ({
                workspaceId,
                title: 'Fixture post ' + position,
                text: 'Fixture content ' + position,
                scheduledAt: new Date(
                  startsAt.getTime() + 60_000 * (position + 1),
                ),
                position,
                ...(options.allLocal || position === 0
                  ? {
                      buttonRows: [
                        [
                          {
                            text: 'Open',
                            url: 'https://example.invalid',
                            style: 'default',
                          },
                        ],
                      ],
                    }
                  : {}),
              }),
            ),
          },
        },
        include: { posts: { orderBy: { position: 'asc' } } },
      });
      return folder;
    }

    it('atomically accepts one command, preserves exact booked times, and returns history only to its author', async () => {
      const folder = await createFolder();
      const command = randomUUID();
      const [first, replay] = await Promise.all([
        activation(db).admit(actorId, folder.id, command),
        activation(second).admit(actorId, folder.id, command),
      ]);
      expect(replay).toEqual(first);
      expect(
        await db.mutualPromotionActivationReceipt.count({
          where: { workspaceId },
        }),
      ).toBe(1);
      expect(
        await db.mutualPromotionWorkItem.count({
          where: { folderId: folder.id },
        }),
      ).toBe(7);
      expect(
        await db.mutualPromotionNativePreparation.count({
          where: { folderPost: { folderId: folder.id } },
        }),
      ).toBe(4);
      const posts = await db.telegramManagedPost.findMany({
        where: { workspaceId },
        orderBy: { scheduledAt: 'asc' },
      });
      expect(posts.map((post) => post.scheduledAt)).toEqual(
        folder.posts.map((post) => post.scheduledAt),
      );
      expect(nativePublish).not.toHaveBeenCalled();
      expect(publication.scheduleManagedPostNatively).not.toHaveBeenCalled();
      await expect(
        activation(second).admit(actorId, randomUUID(), command),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(
        activation(second).admit(teammateId, folder.id, randomUUID()),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(
        receipts(db).detail(teammateId, first.id),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(receipts(db).history(teammateId)).resolves.toEqual([]);
      await expect(
        receipts(db).detail(actorId, first.id),
      ).resolves.toMatchObject({
        total: 5,
        scheduled: 1,
        pending: 4,
        verificationPending: 0,
      });

      await db.telegramManagedPostScheduleAdmission.create({
        data: {
          workspaceId,
          channelId,
          postId: posts[1].id,
          scheduledAt: posts[1].scheduledAt!,
          payloadHash: randomUUID(),
        },
      });
      await db.telegramManagedPost.update({
        where: { id: posts[2].id },
        data: {
          status: 'SCHEDULED',
          scheduleMode: 'TELEGRAM_NATIVE',
          telegramRemoteStatus: 'SCHEDULED',
          telegramScheduledMessageIds: ['123'],
        },
      });
      await expect(
        receipts(second).detail(actorId, first.id),
      ).resolves.toMatchObject({
        total: 5,
        scheduled: 2,
        pending: 2,
        verificationPending: 1,
      });
      await db.mutualPromotionFolder.delete({ where: { id: folder.id } });
      await expect(
        activation(second).admit(actorId, folder.id, command),
      ).resolves.toEqual(first);
      await expect(
        receipts(db).detail(actorId, first.id),
      ).resolves.toMatchObject({ status: 'DELETED', total: 5 });
    });

    it('rolls back an invalid activation and preserves paid-only activation with its finish deadline', async () => {
      const invalid = await createFolder({ posts: 4 });
      await expect(
        activation(db).admit(actorId, invalid.id, randomUUID()),
      ).rejects.toThrow('At least five');
      expect(
        await db.mutualPromotionActivationReceipt.count({
          where: { workspaceId },
        }),
      ).toBe(0);
      expect(
        await db.telegramManagedPost.count({ where: { workspaceId } }),
      ).toBe(0);
      expect(
        await db.mutualPromotionWorkItem.count({
          where: { folderId: invalid.id },
        }),
      ).toBe(0);
      await db.mutualPromotionFolder.delete({ where: { id: invalid.id } });

      const paid = await createFolder({ paid: true });
      const receipt = await activation(db).admit(
        actorId,
        paid.id,
        randomUUID(),
      );
      const work = await db.mutualPromotionWorkItem.findMany({
        where: { folderId: paid.id },
      });
      expect(work).toMatchObject([
        { kind: 'FINISH_FOLDER', dueAt: paid.endsAt },
      ]);
      await expect(
        receipts(db).detail(actorId, receipt.id),
      ).resolves.toMatchObject({ status: 'ACTIVE', total: 0, pending: 0 });
      expect(
        await db.mutualPromotionNativePreparation.count({
          where: { folderPost: { folderId: paid.id } },
        }),
      ).toBe(0);
    });

    it('persists the confirmation wake for all-local delivery and sends no second confirmation', async () => {
      const folder = await createFolder({ allLocal: true });
      await activation(db).admit(actorId, folder.id, randomUUID());
      expect(
        await db.mutualPromotionNativePreparation.findMany({
          where: { folderPost: { folderId: folder.id } },
        }),
      ).toMatchObject([{ confirmation: true }]);
      await activation(second).processNativePreparations(1);
      expect(sendScheduledOnce).toHaveBeenCalledWith(folder.id);
      await activation(db).processNativePreparations(1);
      expect(sendScheduledOnce).toHaveBeenCalledTimes(1);
      expect(nativePublish).not.toHaveBeenCalled();
    });

    it('prepares native placements from durable work and confirms only after every placement is accepted', async () => {
      const folder = await createFolder();
      const receipt = await activation(db).admit(
        actorId,
        folder.id,
        randomUUID(),
      );
      nativePublish.mockImplementation(
        async (
          _workspace,
          _channel,
          postId,
          when,
          _long,
          _actor,
          _native,
          _progress,
          hooks,
        ) => {
          const remoteId = randomUUID();
          await db.$transaction(async (tx) => {
            await hooks!.beforeNativeDispatch!(tx);
            await tx.telegramManagedPostScheduleAdmission.create({
              data: {
                workspaceId,
                channelId,
                postId,
                scheduledAt: when!,
                payloadHash: randomUUID(),
              },
            });
          });
          await db.$transaction(async (tx) => {
            await tx.telegramManagedPost.update({
              where: { id: postId },
              data: {
                status: 'SCHEDULED',
                scheduleMode: 'TELEGRAM_NATIVE',
                telegramRemoteStatus: 'SCHEDULED',
                telegramScheduledMessageIds: [remoteId],
              },
            });
            await tx.telegramManagedPostScheduleAdmission.delete({
              where: { postId },
            });
            await hooks!.afterSchedulePersisted!(tx);
          });
          return {} as Awaited<
            ReturnType<
              TelegramManagedPostPublicationService['publishManagedPost']
            >
          >;
        },
      );
      await activation(second).processNativePreparations(2);
      expect(nativePublish).toHaveBeenCalledTimes(2);
      expect(sendScheduledOnce).not.toHaveBeenCalled();
      await expect(
        receipts(db).detail(actorId, receipt.id),
      ).resolves.toMatchObject({ total: 5, scheduled: 3, pending: 2 });
      await activation(db).processNativePreparations(4);
      expect(nativePublish).toHaveBeenCalledTimes(4);
      expect(sendScheduledOnce).toHaveBeenCalledTimes(1);
      await expect(
        receipts(db).detail(actorId, receipt.id),
      ).resolves.toMatchObject({ total: 5, scheduled: 5, pending: 0 });
      await expect(
        activation(second).nextNativePreparationDueAt(),
      ).resolves.toBeNull();
    });

    it('fences a native request that was admitted before lease takeover and retains verification', async () => {
      const folder = await createFolder();
      const receipt = await activation(db).admit(
        actorId,
        folder.id,
        randomUUID(),
      );
      const folderPostId = folder.posts[1].id;
      await db.mutualPromotionNativePreparation.updateMany({
        where: {
          folderPost: { folderId: folder.id },
          folderPostId: { not: folderPostId },
        },
        data: { dueAt: null },
      });
      let enter!: () => void;
      let release!: () => void;
      const entered = new Promise<void>((resolve) => {
        enter = resolve;
      });
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      nativePublish.mockImplementationOnce(
        async (
          _workspace,
          _channel,
          postId,
          when,
          _long,
          _actor,
          _native,
          _progress,
          hooks?: ManagedPostScheduleCheckpoints,
        ) => {
          await db.$transaction(async (tx: Prisma.TransactionClient) => {
            await hooks!.beforeNativeDispatch!(tx);
            await tx.telegramManagedPostScheduleAdmission.create({
              data: {
                workspaceId,
                channelId,
                postId,
                scheduledAt: when!,
                payloadHash: randomUUID(),
              },
            });
          });
          enter();
          await held;
          await db.$transaction((tx) => hooks!.afterSchedulePersisted!(tx));
          return {} as Awaited<
            ReturnType<
              TelegramManagedPostPublicationService['publishManagedPost']
            >
          >;
        },
      );
      const original = activation(db).processNativePreparations(1);
      try {
        await Promise.race([entered, original]);
        expect(nativePublish).toHaveBeenCalledTimes(1);
        await second.mutualPromotionNativePreparation.update({
          where: { folderPostId },
          data: { dueAt: new Date(Date.now() - 5_000) },
        });
        await activation(second).processNativePreparations(2);
        const winner = await second.mutualPromotionNativePreparation.findUnique(
          { where: { folderPostId } },
        );
        expect(winner).toMatchObject({
          dueAt: null,
          leaseOwner: null,
          confirmation: true,
        });
        release();
        await original;
        expect(
          await db.mutualPromotionNativePreparation.findUnique({
            where: { folderPostId },
          }),
        ).toEqual(winner);
        expect(nativePublish).toHaveBeenCalledTimes(1);
        expect(sendScheduledOnce).not.toHaveBeenCalled();
        await expect(
          receipts(db).detail(actorId, receipt.id),
        ).resolves.toMatchObject({ verificationPending: 1 });
      } finally {
        release();
        await original;
      }
    });

    it('returns 202 and no-store author history from the new authenticated HTTP routes', async () => {
      const folder = await createFolder();
      const module = await Test.createTestingModule({
        controllers: [MutualPromotionActivationReceiptsController],
        providers: [
          {
            provide: MutualPromotionActivationService,
            useValue: activation(db),
          },
          {
            provide: MutualPromotionActivationReceiptsService,
            useValue: receipts(db),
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
            const actor = req.headers['x-test-actor'];
            if (actor !== actorId && actor !== teammateId) return false;
            req.user = { sub: actor };
            return true;
          },
        })
        .compile();
      const app = module.createNestApplication();
      app.useGlobalPipes(
        new ValidationPipe({
          transform: true,
          whitelist: true,
          forbidNonWhitelisted: true,
        }),
      );
      try {
        await app.init();
        const api = request(
          app.getHttpServer() as Parameters<typeof request>[0],
        );
        const command = randomUUID();
        const path = '/mutual-promotion-folders';
        const first = await api
          .post(`${path}/${folder.id}/activation-operations`)
          .set('x-test-actor', actorId)
          .send({ clientCommandId: command })
          .expect(202);
        expect(first.headers['cache-control']).toContain('no-store');
        const receipt = first.body as MutualPromotionActivationReceipt;
        expect(
          await db.mutualPromotionActivationReceipt.count({
            where: { id: receipt.id },
          }),
        ).toBe(1);
        await api
          .get(`${path}/activation-operations/${receipt.id}`)
          .set('x-test-actor', teammateId)
          .expect(404);
        const history = await api
          .get(`${path}/activation-operations`)
          .set('x-test-actor', actorId)
          .expect(200);
        expect(history.body).toHaveLength(1);
        expect(history.body).toMatchObject([
          { id: receipt.id, total: 5, scheduled: 1, pending: 4 },
        ]);
        await api
          .post(`${path}/${folder.id}/activation-operations`)
          .set('x-test-actor', actorId)
          .send({ clientCommandId: 'not-a-uuid' })
          .expect(400);
      } finally {
        await app.close();
      }
    });
  },
);
