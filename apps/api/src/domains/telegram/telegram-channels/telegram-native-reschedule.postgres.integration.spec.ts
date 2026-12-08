import { randomInt, randomUUID } from 'node:crypto';
import { PrismaClient, type TelegramManagedPost } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  AD_PLACEMENT_NATIVE_RESCHEDULE,
  CROSS_PROMOTION_NATIVE_RESCHEDULE,
} from './telegram-native-reschedule-owner';
import { CrossPromotionNativeReschedulePort } from '../../growth/cross-promotion-plans/cross-promotion-native-reschedule.port';
import { CrossPromotionNativeRescheduleService } from '../../growth/cross-promotion-plans/cross-promotion-native-reschedule.service';
import { WorkspaceService } from '../../../common/workspace.service';
import type {
  CrossPromotionNativeRescheduleOperation,
  TelegramNativeRescheduleOperation,
} from '@telegram-system/shared';
import { TelegramAdSaleNativeReschedulePort } from '../telegram-ad-sales/telegram-ad-sale-native-reschedule.port';
import { TelegramAdSalesHttpAuthorizationService } from '../telegram-ad-sales/telegram-ad-sales-http-authorization.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { RequestContextService } from '../../../common/request-context/request-context.service';
import { updateManagedPostIdentityIfUnchanged } from './telegram-managed-post-identity-write';
import { managedPostScheduleContentHash } from './telegram-managed-post-schedule-admission';
import { TelegramNativeRescheduleService } from './telegram-native-reschedule.service';
import { TelegramNativeRescheduleWorker } from './telegram-native-reschedule-worker.service';
import { TelegramManagedPostNativeRecoveryStore } from './telegram-managed-post-native-recovery.store';
import {
  recoverAcknowledgedNativeReplacement,
  withOrdinaryNativeReplacement,
} from './telegram-managed-post-native-replacement';
import type { ManagedPostScheduleCheckpoints } from './telegram-managed-post-schedule-admission';
import {
  claimNativeReschedule,
  nativeRescheduleOwner,
} from './telegram-native-reschedule-store';
import { TelegramManagedPostPublisherService } from './telegram-managed-post-publisher.service';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';
import { TelegramManagedPostSendJournalService } from './telegram-managed-post-send-journal.service';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Durable native reschedule with PostgreSQL', () => {
  let db: PrismaClient;
  let second: PrismaClient;
  let workspaceId: string;
  let actorId: string;
  let otherId: string;
  let post: TelegramManagedPost;
  let sourceId: string;
  let chatId: string;
  let newMessageIds: string[];
  let scheduledAt: Date;
  let dispatches: number;
  let failure: 'NONE' | 'BEFORE_EFFECT' | 'AFTER_CANCEL' | 'AFTER_ACK';
  let service: TelegramNativeRescheduleService;
  let worker: TelegramNativeRescheduleWorker;
  let restartedWorker: TelegramNativeRescheduleWorker;

  beforeAll(async () => {
    if (
      !['127.0.0.1', 'localhost', '[::1]'].includes(
        new URL(connectionString!).hostname,
      )
    )
      throw new Error('Local test database required');
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    second = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    await Promise.all([db.$connect(), second.$connect()]);
  });

  function makeWorker(client: PrismaClient) {
    const store = new TelegramManagedPostNativeRecoveryStore(client as never);
    return new TelegramNativeRescheduleWorker(
      client as never,
      {
        registerRequestByContextId: jest.fn(),
        resolve: () =>
          Promise.resolve({
            publishManagedPost: async (
              workspace: string,
              channel: string,
              postId: string,
              time: Date,
              _mode: unknown,
              _actor: unknown,
              _native: unknown,
              _slot: unknown,
              checkpoints: ManagedPostScheduleCheckpoints,
            ) => {
              const original =
                await client.telegramManagedPost.findUniqueOrThrow({
                  where: { id: postId },
                });
              const command = checkpoints.ordinaryNativeReschedule!;
              return withOrdinaryNativeReplacement({
                prisma: client as never,
                post: original,
                channelReference: { telegramChatId: chatId } as never,
                access: {} as never,
                mtprotoClient: {} as never,
                scheduleAt: time,
                command,
                publish: async () => {
                  await client.$transaction((tx) =>
                    checkpoints.beforePreparationPersist!(tx),
                  );
                  const identity = {
                    workspaceId: workspace,
                    channelId: channel,
                    postId,
                    owner: command.owner,
                  };
                  await store.prepare({
                    ...identity,
                    sourceId,
                    scheduledAt: time,
                    previousScheduledAt: original.scheduledAt,
                    previousSourceId: original.sourceId,
                    oldMessageIds: original.telegramScheduledMessageIds,
                  });
                  if (failure === 'BEFORE_EFFECT')
                    throw new Error('Process stopped before remote effect');
                  await client.$transaction((tx) =>
                    checkpoints.beforeNativeDispatch!(tx),
                  );
                  await command.assertActive();
                  await store.start(identity, {
                    scheduledAt: original.scheduledAt!,
                    updatedAt: original.updatedAt,
                    sourceId,
                  });
                  dispatches++;
                  await store.cancelled(identity);
                  if (failure === 'AFTER_CANCEL')
                    throw new Error('Remote outcome unavailable');
                  await store.acknowledged({ ...identity, newMessageIds });
                  if (failure === 'AFTER_ACK')
                    throw new Error('Lost projection');
                  return client.$transaction(async (tx) => {
                    const saved = await tx.telegramManagedPost.update({
                      where: { id: postId, deliveryClaimOwner: command.owner },
                      data: {
                        scheduledAt: time,
                        telegramScheduledMessageIds: newMessageIds,
                        publicationSlotId: null,
                      },
                    });
                    await checkpoints.afterSchedulePersisted!(tx);
                    return saved;
                  });
                },
              });
            },
          }),
      } as never,
    );
  }

  beforeEach(async () => {
    const key = randomUUID();
    actorId = (
      await db.user.create({
        data: {
          email: `reschedule-${key}@example.invalid`,
          name: key,
          passwordHash: 'fixture',
        },
      })
    ).id;
    otherId = (
      await db.user.create({
        data: {
          email: `other-${key}@example.invalid`,
          name: key,
          passwordHash: 'fixture',
        },
      })
    ).id;
    workspaceId = (await db.workspace.create({ data: { name: key } })).id;
    const member = await db.workspaceMember.create({
      data: { workspaceId, userId: actorId, role: 'owner' },
    });
    await db.workspaceMember.create({
      data: { workspaceId, userId: otherId, role: 'owner' },
    });
    chatId = String(randomInt(100000, 999999));
    const senderId = String(randomInt(10000, 99999));
    const channel = await db.telegramChannel.create({
      data: {
        workspaceId,
        title: key,
        telegramChatId: chatId,
        assignedMemberId: member.id,
        autoSyncEnabled: false,
      },
    });
    sourceId = (
      await db.telegramUserAccountIntegration.create({
        data: {
          workspaceId,
          telegramUserId: senderId,
          label: key,
          apiId: 'fixture',
          apiHashEncrypted: 'fixture',
          apiHashIv: 'fixture',
          apiHashAuthTag: 'fixture',
          status: 'connected',
        },
      })
    ).id;
    post = await db.telegramManagedPost.create({
      data: {
        workspaceId,
        telegramChannelId: channel.id,
        assignedMemberId: member.id,
        title: key,
        text: key,
        status: 'SCHEDULED',
        scheduleMode: 'TELEGRAM_NATIVE',
        telegramRemoteStatus: 'SCHEDULED',
        scheduledAt: new Date(Date.now() + 3_600_000),
        telegramScheduledMessageIds: ['301'],
        sourceType: 'MTPROTO',
        sourceId,
        nativeTelegramChatId: chatId,
        nativeTelegramUserId: senderId,
        origin: 'SYSTEM',
        telegramLinkSource: 'AUTO',
      },
    });
    scheduledAt = new Date(Math.floor((Date.now() + 7_200_000) / 1000) * 1000);
    newMessageIds = [String(randomInt(1000, 99999))];
    failure = 'NONE';
    dispatches = 0;
    worker = makeWorker(db);
    restartedWorker = makeWorker(second);
    service = new TelegramNativeRescheduleService(
      db as never,
      { workspace: () => Promise.resolve(workspaceId) } as never,
      { wake: jest.fn() } as never,
    );
  });

  afterEach(async () => {
    await db.telegramManagedPostScheduleAdmission.deleteMany({
      where: { workspaceId },
    });
    await db.workspace.delete({ where: { id: workspaceId } });
    await db.user.deleteMany({ where: { id: { in: [actorId, otherId] } } });
  });
  afterAll(async () => {
    await Promise.all([db?.$disconnect(), second?.$disconnect()]);
  });

  const command = () => ({
    clientCommandId: `${Date.now()}:${randomUUID()}`,
    originalScheduledAt: post.scheduledAt!.toISOString(),
    scheduledAt: scheduledAt.toISOString(),
    expectedRevision: post.updatedAt.toISOString(),
  });
  const admit = (input = command()) =>
    service.admit(actorId, post.telegramChannelId, post.id, input);
  const detail = (id: string) =>
    service.detail(actorId, post.telegramChannelId, post.id, id);
  const current = () =>
    db.telegramManagedPost.findUniqueOrThrow({ where: { id: post.id } });

  it('replays one admission across clients and projects the exact saved acknowledgement once', async () => {
    const input = command();
    const otherService = new TelegramNativeRescheduleService(
      second as never,
      { workspace: () => Promise.resolve(workspaceId) } as never,
      { wake: jest.fn() } as never,
    );
    const [first, duplicate] = await Promise.all([
      admit(input),
      otherService.admit(actorId, post.telegramChannelId, post.id, input),
    ]);
    expect(first.id).toBe(duplicate.id);
    expect(first.status).toBe('PENDING');
    expect((await current()).scheduledAt).toEqual(post.scheduledAt);
    await expect(admit()).rejects.toMatchObject({ status: 409 });
    await expect(
      service.detail(
        otherId,
        post.telegramChannelId,
        post.id,
        input.clientCommandId,
      ),
    ).rejects.toMatchObject({ status: 404 });
    expect(
      await Promise.all([worker.processNext(), restartedWorker.processNext()]),
    ).toEqual(expect.arrayContaining([true, false]));
    const result = await detail(input.clientCommandId);
    const projection = await current();
    expect(result).toMatchObject({
      status: 'SUCCESS',
      scheduledAt: scheduledAt.toISOString(),
      resultMessageIds: newMessageIds,
      resultRevision: projection.updatedAt.toISOString(),
    });
    expect(projection).toMatchObject({
      scheduledAt,
      telegramScheduledMessageIds: newMessageIds,
      deliveryClaimOwner: null,
    });
    expect(dispatches).toBe(1);
  });

  it.each([
    'ordinary',
    'protected advertising',
    'legacy advertising',
    'protected advertising recovered ACK',
    'protected advertising uncertain cancellation',
    'protected advertising concurrent metrics',
    'promotion',
    'promotion recovered ACK',
    'promotion mixed',
    'promotion published ACK',
  ] as const)(
    'executes the canonical %s publication path with exact admission after a pre-effect retry',
    async (mode) => {
      const promotion = mode.startsWith('promotion');
      const lateAck = mode === 'promotion published ACK';
      const related = mode !== 'ordinary' && !promotion;
      let cancellations = 0;
      let priorId: string | undefined;
      const auth = new WorkspaceAuthorizationService(
        db as never,
        new RequestContextService(),
        { resolveWorkspaceIdForUser: async () => workspaceId } as never,
      );
      const port = new TelegramAdSaleNativeReschedulePort(
        new TelegramAdSalesHttpAuthorizationService(db as never, auth),
      );
      let binding:
        | {
            adSaleId: string;
            adSalePlacementId: string;
            expectedPlacementRevision: Date;
            originalPlacementScheduledAt: Date;
          }
        | undefined;
      if (related) {
        const tomorrow = new Date(Date.now() + 86400_000);
        tomorrow.setUTCHours(18, 10, 0, 0);
        scheduledAt = new Date(tomorrow);
        scheduledAt.setUTCHours(10, 10, 0, 0);
        post = await db.telegramManagedPost.update({
          where: { id: post.id },
          data: {
            scheduledAt: tomorrow,
            nativeScheduleLineageRequired: mode.startsWith(
              'protected advertising',
            ),
          },
        });
        const sale = await db.telegramAdSale.create({
          data: {
            workspaceId,
            advertiserName: 'Synthetic reschedule',
            settlementCurrency: 'USD',
            status: 'IN_PROGRESS',
          },
        });
        const placement = await db.telegramAdSalePlacement.create({
          data: {
            workspaceId,
            telegramAdSaleId: sale.id,
            telegramChannelId: post.telegramChannelId,
            managedPostId: post.id,
            status: 'SCHEDULED',
            scheduledAt: tomorrow,
            scheduledManagedAt: tomorrow,
            timezone: 'UTC',
            pricingMode: 'MANUAL',
            expectedViews: 100,
            recommendedPrice: 100,
            minimumPrice: 80,
            agreedPrice: 100,
            currency: 'USD',
          },
        });
        binding = {
          adSaleId: sale.id,
          adSalePlacementId: placement.id,
          expectedPlacementRevision: placement.updatedAt,
          originalPlacementScheduledAt: tomorrow,
        };
        if (mode.startsWith('protected advertising')) {
          priorId = randomUUID();
          await db.telegramAdSalePlacementDraftScheduleOperation.create({
            data: {
              id: priorId,
              workspaceId,
              actorUserId: actorId,
              clientCommandId: randomUUID(),
              requestHash: 'a'.repeat(64),
              telegramAdSaleId: sale.id,
              telegramAdSalePlacementId: placement.id,
              telegramChannelId: post.telegramChannelId,
              bookedAt: tomorrow,
              expectedUpdatedAt: placement.updatedAt,
              timezone: 'UTC',
              isPermanentSnapshot: false,
              managedPostId: post.id,
              attachedPlacementUpdatedAt: placement.updatedAt,
              attachedPostUpdatedAt: post.updatedAt,
              attachedPostContentHash: managedPostScheduleContentHash(post),
              resultPlacementUpdatedAt: placement.updatedAt,
              resultPostUpdatedAt: post.updatedAt,
              phase: 'SCHEDULED',
              nativeDispatchStartedAt: new Date(),
              nativeUpdatesCheckpoint: {
                pts: 10,
                qts: 0,
                date: Math.floor(Date.now() / 1000),
                seq: 1,
              },
            },
          });
          await db.telegramAdSalePlacementNativeScheduleAck.create({
            data: {
              operationId: priorId,
              workspaceId,
              managedPostId: post.id,
              bookedAt: tomorrow,
              postUpdatedAt: post.updatedAt,
              sourceId,
              telegramChatId: chatId,
              telegramUserId: post.nativeTelegramUserId!,
              scheduledMessageIds: post.telegramScheduledMessageIds,
              publicationCheckDueAt: new Date(+tomorrow + 5000),
            },
          });
        }
        await expect(admit()).rejects.toMatchObject({ status: 409 });
      }
      const vpPort = new CrossPromotionNativeReschedulePort();
      const vpService = new CrossPromotionNativeRescheduleService(
        db as never,
        new WorkspaceService(db as never, new RequestContextService(), {
          headers: { 'x-workspace-id': workspaceId },
        } as never),
        service,
      );
      let vpGroup: CrossPromotionNativeRescheduleOperation | undefined;
      let vpPlanId: string | undefined;
      let vpLocalPost: TelegramManagedPost | undefined;
      if (promotion) {
        const tomorrow = new Date(Date.now() + 86400_000);
        tomorrow.setUTCHours(18, 10, 0, 0);
        scheduledAt = new Date(tomorrow);
        scheduledAt.setUTCHours(10, 10, 0, 0);
        post = await db.telegramManagedPost.update({
          where: { id: post.id },
          data: { scheduledAt: tomorrow },
        });
        if (lateAck)
          scheduledAt = new Date(
            Math.floor((Date.now() + 15000) / 1000) * 1000,
          );
        if (mode === 'promotion mixed')
          vpLocalPost = await db.telegramManagedPost.create({
            data: {
              workspaceId,
              telegramChannelId: post.telegramChannelId,
              assignedMemberId: post.assignedMemberId,
              title: 'Local VP side',
              text: 'Local synthetic post',
              status: 'SCHEDULED',
              scheduleMode: 'LOCAL',
              telegramRemoteStatus: 'NONE',
              scheduledAt: new Date(+tomorrow + 600000),
              sourceType: 'BOT',
              sourceId: 'fixture-bot',
              origin: 'SYSTEM',
            },
          });
        const plan = await db.crossPromotionPlan.create({
          data: {
            workspaceId,
            kind: 'DIRECT_MUTUAL',
            status: 'SCHEDULED',
            title: 'Synthetic VP native',
            publisherChannelIds: [post.telegramChannelId],
            partnerChannelIds: [],
            targets: [],
            publicationPost: {
              title: post.title,
              text: post.text,
              publisherPublications: [
                {
                  id: 'publication',
                  post: { title: post.title, text: post.text },
                  placements: [
                    {
                      telegramChannelId: post.telegramChannelId,
                      scheduledAt: tomorrow.toISOString(),
                    },
                  ],
                },
                ...(vpLocalPost
                  ? [
                      {
                        id: 'local-publication',
                        post: {
                          title: vpLocalPost.title,
                          text: vpLocalPost.text,
                        },
                        placements: [
                          {
                            telegramChannelId: vpLocalPost.telegramChannelId,
                            scheduledAt: vpLocalPost.scheduledAt!.toISOString(),
                          },
                        ],
                      },
                    ]
                  : []),
              ],
            },
            scheduledAt: tomorrow,
            nextDueAt: tomorrow,
            placementPostIds: [
              {
                telegramChannelId: post.telegramChannelId,
                managedPostId: post.id,
                publicationId: 'publication',
              },
              ...(vpLocalPost
                ? [
                    {
                      telegramChannelId: vpLocalPost.telegramChannelId,
                      managedPostId: vpLocalPost.id,
                      publicationId: 'local-publication',
                    },
                  ]
                : []),
            ],
            createdByUserId: actorId,
          },
        });
        vpPlanId = plan.id;
        await expect(admit()).rejects.toMatchObject({ status: 409 });
        const native = command();
        const input = {
          clientCommandId: native.clientCommandId,
          expectedPlanRevision: plan.updatedAt.toISOString(),
          changes: [
            {
              publicationId: 'publication',
              channelId: post.telegramChannelId,
              postId: post.id,
              originalScheduledAt: native.originalScheduledAt,
              scheduledAt: native.scheduledAt,
              expectedRevision: native.expectedRevision,
            },
            ...(vpLocalPost
              ? [
                  {
                    publicationId: 'local-publication',
                    channelId: vpLocalPost.telegramChannelId,
                    postId: vpLocalPost.id,
                    originalScheduledAt: vpLocalPost.scheduledAt!.toISOString(),
                    scheduledAt: new Date(+scheduledAt + 600000).toISOString(),
                    expectedRevision: vpLocalPost.updatedAt.toISOString(),
                  },
                ]
              : []),
          ],
        };
        vpGroup = await vpService.admit(actorId, plan.id, input);
        if (vpLocalPost) {
          expect(vpGroup).toMatchObject({
            status: 'PENDING',
            total: 2,
            succeeded: 1,
            localResults: [
              {
                postId: vpLocalPost.id,
                scheduledAt: new Date(+scheduledAt + 600000).toISOString(),
              },
            ],
          });
          expect(
            (
              await db.telegramManagedPost.findUniqueOrThrow({
                where: { id: vpLocalPost.id },
              })
            ).scheduledAt,
          ).toEqual(new Date(+scheduledAt + 600000));
        }
        expect(await vpService.admit(actorId, plan.id, input)).toEqual(vpGroup);
        expect(await vpService.list(otherId, plan.id)).toEqual([]);
        await expect(
          vpService.detail(otherId, plan.id, vpGroup.id),
        ).rejects.toMatchObject({ status: 404 });
        await expect(
          detail(vpGroup.items![0].clientCommandId),
        ).rejects.toMatchObject({ status: 404 });
      }
      const accepted: TelegramNativeRescheduleOperation = vpGroup
        ? vpGroup.items![0]
        : binding
          ? await service.admit(
              actorId,
              post.telegramChannelId,
              post.id,
              command(),
              {
                ...binding,
                prepare: (tx, context) =>
                  port.prepareAdmission(tx, { ...context, ...binding! }),
              },
            )
          : await admit();
      const readDetail = async () =>
        vpGroup
          ? (await vpService.detail(actorId, vpPlanId!, vpGroup.id)).items![0]
          : service.detail(
              actorId,
              post.telegramChannelId,
              post.id,
              accepted.clientCommandId,
              binding,
            );
      if (binding) {
        await expect(detail(accepted.clientCommandId)).rejects.toMatchObject({
          status: 404,
        });
        expect(
          await service.listAdSale(actorId, binding.adSaleId),
        ).toMatchObject([{ id: accepted.id }]);
        expect(
          await service.detailAdSale(actorId, binding.adSaleId, accepted.id),
        ).toMatchObject({ id: accepted.id });
        expect(await service.listAdSale(otherId, binding.adSaleId)).toEqual([]);
        await expect(
          service.detailAdSale(otherId, binding.adSaleId, accepted.id),
        ).rejects.toMatchObject({ status: 404 });
        await expect(
          service.cancelAdSale(otherId, binding.adSaleId, accepted.id),
        ).rejects.toMatchObject({ status: 404 });
      }
      let transportAvailable = false;
      const publishedId = '901';
      const publishedAt = new Date(+scheduledAt + 1000);
      const transport = {
        getNativeSchedulePublishedMessages: jest.fn(
          async (
            request: Parameters<
              TelegramMtprotoClient['getNativeSchedulePublishedMessages']
            >[0],
          ) => {
            expect(request).toMatchObject({
              expectedTelegramUserId: post.nativeTelegramUserId,
              channel: { telegramChatId: chatId },
              scheduledMessageIds: newMessageIds,
              checkpoint: { pts: 31 },
            });
            return [
              {
                id: publishedId,
                text: post.text!,
                date: publishedAt.toISOString(),
                hasMedia: false,
                isScheduled: false,
              },
            ];
          },
        ),
        getScheduledHistory: jest.fn(
          async (
            request: Parameters<
              TelegramMtprotoClient['getScheduledHistory']
            >[0],
          ) => {
            expect(request).toMatchObject({
              readOnly: true,
              expectedTelegramUserId: post.nativeTelegramUserId,
              channel: { telegramChatId: chatId },
            });
            return newMessageIds.map((id) => ({
              id,
              text: post.text!,
              date: scheduledAt.toISOString(),
              hasMedia: false,
            }));
          },
        ),
        publishPost: async (
          params: Parameters<TelegramMtprotoClient['publishPost']>[0],
        ) => {
          if (!transportAvailable)
            throw new Error('Controlled pre-effect read failure');
          expect(params.scheduleAt).toEqual(scheduledAt);
          expect(params.replacement?.messageIds).toEqual(
            post.telegramScheduledMessageIds,
          );
          params.replacement!.validate([
            {
              id: post.telegramScheduledMessageIds[0],
              text: post.text!,
              date: post.scheduledAt!.toISOString(),
              hasMedia: false,
            },
          ] as never);
          await params.beforeSend?.(
            related || promotion
              ? { pts: 31, qts: 0, date: Math.floor(Date.now() / 1000), seq: 2 }
              : undefined,
          );
          expect(
            await db.telegramManagedPostScheduleAdmission.count({
              where: { postId: post.id },
            }),
          ).toBe(1);
          await params.replacement!.beforeChange();
          cancellations++;
          expect((await current()).scheduledAt).toEqual(post.scheduledAt);
          if (mode === 'protected advertising uncertain cancellation')
            throw new Error('Synthetic unknown cancellation acknowledgement');
          await params.replacement!.afterCancel?.();
          expect(params.beforeEachSend).toBeDefined();
          await params.beforeEachSend?.();
          if (mode === 'protected advertising concurrent metrics')
            await db.telegramAdSalePlacement.update({
              where: { id: binding!.adSalePlacementId },
              data: { actualViews24h: 100 },
            });
          dispatches++;
          return newMessageIds;
        },
      };
      const sources = {
        sourcesForChannel: () =>
          Promise.resolve([
            {
              sourceId,
              sourceType: 'MTPROTO',
              permissions: { canPostMessages: true, canDeleteMessages: true },
            },
          ]),
      };
      const access = {
        mtprotoChannelReference: () => ({ telegramChatId: chatId }),
        connectedAccount: () =>
          db.telegramUserAccountIntegration.findUniqueOrThrow({
            where: { id: sourceId },
          }),
        accountCredentials: () => ({}),
      };
      const presentation = new TelegramManagedPostPresentationService({
        resolveInternalLinks: ({ text }: { text: string }) =>
          Promise.resolve(text),
      } as never);
      const revisions = new TelegramManagedPostRevisionStore(db as never);
      const journal = new TelegramManagedPostNativeRecoveryStore(db as never);
      const publisher = new TelegramManagedPostPublisherService(
        db as never,
        new TelegramManagedPostSendJournalService(db as never),
        transport as never,
        sources as never,
        {} as never,
        access as never,
        presentation,
        revisions,
        {} as never,
        {
          persistMediaUrls: (mediaItems: unknown[], imageUrls: string[]) => ({
            mediaItems,
            imageUrls,
          }),
        } as never,
        {} as never,
        journal,
      );
      const publication = new TelegramManagedPostPublicationService(
        db as never,
        transport as never,
        sources as never,
        {} as never,
        access as never,
        {} as never,
        presentation,
        revisions,
        {} as never,
        {} as never,
        publisher,
      );
      const canonicalWorker = new TelegramNativeRescheduleWorker(
        db as never,
        {
          registerRequestByContextId: jest.fn(),
          resolve: (token: unknown) =>
            Promise.resolve(
              token === AD_PLACEMENT_NATIVE_RESCHEDULE
                ? port
                : token === CROSS_PROMOTION_NATIVE_RESCHEDULE
                  ? vpPort
                  : token === TelegramChannelAccessService
                    ? access
                    : token === TelegramMtprotoClient
                      ? transport
                      : publication,
            ),
        } as never,
      );
      await canonicalWorker.processNext();
      expect((await readDetail()).status).toBe('PENDING');
      expect((await current()).updatedAt).toEqual(post.updatedAt);
      expect(dispatches).toBe(0);
      await db.telegramManagedPostNativeRescheduleOperation.update({
        where: { id: accepted.id },
        data: { dueAt: new Date(0) },
      });
      transportAvailable = true;
      if (mode.endsWith('recovered ACK') || lateAck)
        jest
          .spyOn(promotion ? vpPort : port, 'projectAcknowledgement')
          .mockRejectedValueOnce(new Error('Synthetic loss after remote ACK'));
      await canonicalWorker.processNext();
      if (mode === 'protected advertising uncertain cancellation') {
        expect(await readDetail()).toMatchObject({ status: 'UNKNOWN' });
        expect(cancellations).toBe(1);
        expect(dispatches).toBe(0);
        expect(await canonicalWorker.processNext()).toBe(false);
        expect(
          await db.telegramAdSalePlacement.findUniqueOrThrow({
            where: { id: binding!.adSalePlacementId },
          }),
        ).toMatchObject({ scheduledAt: post.scheduledAt, status: 'SCHEDULED' });
        expect(
          await db.telegramAdSalePlacementNativeScheduleAck.findUniqueOrThrow({
            where: { operationId: priorId! },
          }),
        ).toMatchObject({
          scheduledMessageIds: post.telegramScheduledMessageIds,
          publicationCheckDueAt: new Date(+post.scheduledAt! + 5000),
        });
        await db.telegramManagedPostScheduleAdmission.deleteMany({
          where: { workspaceId },
        });
        await db.telegramAdSalePlacement.deleteMany({ where: { workspaceId } });
        await db.telegramManagedPost.deleteMany({ where: { workspaceId } });
        return;
      }
      if (lateAck) {
        expect(await readDetail()).toMatchObject({ status: 'PENDING' });
        expect(dispatches).toBe(1);
        await new Promise((resolve) =>
          setTimeout(resolve, Math.max(0, +publishedAt - Date.now() + 100)),
        );
        await db.telegramManagedPostNativeRescheduleOperation.update({
          where: { id: accepted.id },
          data: { dueAt: new Date(0) },
        });
        const waiting = await current();
        expect(
          await updateManagedPostIdentityIfUnchanged(db as never, waiting, {
            status: 'PUBLISHED',
            telegramMessageIds: ['902'],
            telegramScheduledMessageIds: [],
          }),
        ).toBe(false);
        await canonicalWorker.processNext();
        expect(
          transport.getNativeSchedulePublishedMessages,
        ).toHaveBeenCalledTimes(1);
        expect(transport.getScheduledHistory).not.toHaveBeenCalled();
        expect(await readDetail()).toMatchObject({
          status: 'SUCCESS',
          resultMessageIds: newMessageIds,
          publishedMessageIds: [publishedId],
          publishedAt: publishedAt.toISOString(),
        });
        expect(await current()).toMatchObject({
          status: 'PUBLISHED',
          scheduledAt: null,
          publishedAt,
          telegramScheduledMessageIds: [],
          telegramMessageIds: [publishedId],
          deliveryClaimOwner: null,
        });
        expect(
          await db.crossPromotionPlan.findUniqueOrThrow({
            where: { id: vpPlanId },
          }),
        ).toMatchObject({ scheduledAt, nextDueAt: scheduledAt });
        expect(
          await db.telegramManagedPostScheduleAdmission.count({
            where: { postId: post.id },
          }),
        ).toBe(0);
        expect(dispatches).toBe(1);
        expect(cancellations).toBe(1);
        return;
      }
      if (mode.endsWith('recovered ACK')) {
        expect(await readDetail()).toMatchObject({ status: 'PENDING' });
        expect(dispatches).toBe(1);
        await db.telegramManagedPostNativeRescheduleOperation.update({
          where: { id: accepted.id },
          data: { dueAt: new Date(0) },
        });
        await canonicalWorker.processNext();
        expect((await current()).scheduledAt).toEqual(scheduledAt);
        expect(await readDetail()).toMatchObject({ status: 'PENDING' });
        await canonicalWorker.processNext();
        expect(transport.getScheduledHistory).toHaveBeenCalledTimes(1);
      }
      expect(await readDetail()).toMatchObject({
        status: 'SUCCESS',
        resultMessageIds: newMessageIds,
      });
      expect(await current()).toMatchObject({
        scheduledAt,
        telegramScheduledMessageIds: newMessageIds,
        deliveryClaimOwner: null,
        nativeTelegramChatId: chatId,
      });
      expect(
        await db.telegramManagedPostScheduleAdmission.count({
          where: { postId: post.id },
        }),
      ).toBe(0);
      expect(dispatches).toBe(1);
      expect(cancellations).toBe(1);
      if (vpGroup) {
        const receipt = await vpService.detail(actorId, vpPlanId!, vpGroup.id);
        expect(receipt).toMatchObject({
          status: 'SUCCESS',
          succeeded: vpLocalPost ? 2 : 1,
          items: [
            {
              promotion: {
                operationId: vpGroup.id,
                publicationId: 'publication',
                resultPlanRevision: expect.any(String),
              },
              resultMessageIds: newMessageIds,
            },
          ],
        });
        expect(
          await db.crossPromotionPlan.findUniqueOrThrow({
            where: { id: vpPlanId },
          }),
        ).toMatchObject({
          scheduledAt,
          nextDueAt: scheduledAt,
          placementPostIds: expect.arrayContaining([
            {
              telegramChannelId: post.telegramChannelId,
              managedPostId: post.id,
              publicationId: 'publication',
            },
          ]),
        });
        if (vpLocalPost)
          expect(
            (
              await db.telegramManagedPost.findUniqueOrThrow({
                where: { id: vpLocalPost.id },
              })
            ).scheduledAt,
          ).toEqual(new Date(+scheduledAt + 600000));
      }
      if (binding) {
        const receipt = await readDetail();
        expect(receipt.adPlacement).toMatchObject({
          saleId: binding.adSaleId,
          placementId: binding.adSalePlacementId,
          resultRevision: expect.any(String),
        });
        expect(
          await db.telegramAdSalePlacement.findUniqueOrThrow({
            where: { id: binding.adSalePlacementId },
          }),
        ).toMatchObject({
          scheduledAt,
          scheduledManagedAt: scheduledAt,
          status: 'SCHEDULED',
        });
        const replacement =
          await db.telegramAdSalePlacementDraftScheduleOperation.findFirstOrThrow(
            { where: { replacementForNativeRescheduleId: accepted.id } },
          );
        if (mode === 'protected advertising concurrent metrics')
          expect(
            await db.telegramAdSalePlacement.findUniqueOrThrow({
              where: { id: binding.adSalePlacementId },
            }),
          ).toMatchObject({ actualViews24h: 100 });
        expect(replacement).toMatchObject({
          phase: 'SCHEDULED',
          bookedAt: scheduledAt,
          managedPostId: post.id,
          nativeUpdatesCheckpoint: { pts: 31 },
        });
        expect(
          await db.telegramAdSalePlacementNativeScheduleAck.findUniqueOrThrow({
            where: { operationId: replacement.id },
          }),
        ).toMatchObject({
          bookedAt: scheduledAt,
          scheduledMessageIds: newMessageIds,
          publicationCheckDueAt: new Date(+scheduledAt + 5000),
        });
        expect(await current()).toMatchObject({
          nativeScheduleLineageRequired: true,
          nativeSchedulePublicationVerifiedAt: null,
        });
        if (priorId) {
          expect(
            await db.telegramAdSalePlacementDraftScheduleOperation.findUniqueOrThrow(
              { where: { id: priorId } },
            ),
          ).toMatchObject({
            bookedAt: post.scheduledAt,
            phase: 'SCHEDULED',
            supersededByOperationId: replacement.id,
          });
          expect(
            await db.telegramAdSalePlacementNativeScheduleAck.findUniqueOrThrow(
              { where: { operationId: priorId } },
            ),
          ).toMatchObject({
            bookedAt: post.scheduledAt,
            scheduledMessageIds: post.telegramScheduledMessageIds,
            publicationCheckDueAt: null,
          });
        }
        await db.telegramAdSalePlacement.deleteMany({ where: { workspaceId } });
        await db.telegramManagedPost.deleteMany({ where: { workspaceId } });
      }
    },
    30000,
  );

  it.each(['native', 'mixed'] as const)(
    'atomically admits %s VP stages and cancels only untouched stages',
    async (mode) => {
      const mixed = mode === 'mixed';
      const secondPost = await db.telegramManagedPost.create({
        data: {
          workspaceId,
          telegramChannelId: post.telegramChannelId,
          assignedMemberId: post.assignedMemberId,
          title: 'Second VP post',
          text: 'Second synthetic promotion',
          status: 'SCHEDULED',
          scheduleMode: mixed ? 'LOCAL' : 'TELEGRAM_NATIVE',
          telegramRemoteStatus: mixed ? 'NONE' : 'SCHEDULED',
          scheduledAt: new Date(+post.scheduledAt! + 600000),
          telegramScheduledMessageIds: mixed ? [] : ['401'],
          sourceType: mixed ? 'BOT' : 'MTPROTO',
          sourceId: mixed ? 'fixture-bot' : sourceId,
          nativeTelegramChatId: mixed ? null : chatId,
          nativeTelegramUserId: mixed ? null : post.nativeTelegramUserId,
          origin: 'SYSTEM',
          telegramLinkSource: 'AUTO',
        },
      });
      const posts = [post, secondPost];
      const plan = await db.crossPromotionPlan.create({
        data: {
          workspaceId,
          kind: 'DIRECT_MUTUAL',
          status: 'SCHEDULED',
          title: 'Synthetic native batch',
          publisherChannelIds: [post.telegramChannelId],
          partnerChannelIds: [],
          targets: [],
          publicationPost: {
            title: 'Synthetic native batch',
            text: '',
            publisherPublications: posts.map((item, index) => ({
              id: `publication-${index}`,
              post: { title: item.title, text: item.text },
              placements: [
                {
                  telegramChannelId: item.telegramChannelId,
                  scheduledAt: item.scheduledAt!.toISOString(),
                },
              ],
            })),
          },
          scheduledAt: post.scheduledAt!,
          nextDueAt: post.scheduledAt!,
          placementPostIds: posts.map((item, index) => ({
            telegramChannelId: item.telegramChannelId,
            managedPostId: item.id,
            publicationId: `publication-${index}`,
          })),
          createdByUserId: actorId,
        },
      });
      const vpService = new CrossPromotionNativeRescheduleService(
        db as never,
        new WorkspaceService(db as never, new RequestContextService(), {
          headers: { 'x-workspace-id': workspaceId },
        } as never),
        service,
      );
      const input = {
        clientCommandId: `${Date.now()}:${randomUUID()}`,
        expectedPlanRevision: plan.updatedAt.toISOString(),
        changes: posts.map((item, index) => ({
          publicationId: `publication-${index}`,
          channelId: item.telegramChannelId,
          postId: item.id,
          originalScheduledAt: item.scheduledAt!.toISOString(),
          scheduledAt: new Date(+scheduledAt + index * 600000).toISOString(),
          expectedRevision: item.updatedAt.toISOString(),
        })),
      };
      await expect(
        vpService.admit(actorId, plan.id, {
          ...input,
          changes: [
            input.changes[0],
            {
              ...input.changes[1],
              expectedRevision: new Date(0).toISOString(),
            },
          ],
        }),
      ).rejects.toMatchObject({ status: 409 });
      expect(
        await db.crossPromotionNativeRescheduleOperation.count({
          where: { workspaceId },
        }),
      ).toBe(0);
      expect(
        await db.telegramManagedPostNativeRescheduleOperation.count({
          where: { workspaceId },
        }),
      ).toBe(0);
      const group = await vpService.admit(actorId, plan.id, input);
      expect(group).toMatchObject({
        status: 'PENDING',
        total: 2,
        succeeded: mixed ? 1 : 0,
        canCancel: true,
      });
      expect(await vpService.admit(actorId, plan.id, input)).toEqual(group);
      if (mixed) {
        const cancelled = await vpService.cancel(actorId, plan.id, group.id);
        expect(cancelled).toMatchObject({
          status: 'PARTIAL',
          total: 2,
          succeeded: 1,
          canCancel: false,
        });
        expect(cancelled.items!.map((item) => item.status)).toEqual([
          'CANCELLED',
        ]);
        expect(
          await db.telegramManagedPost.findUniqueOrThrow({
            where: { id: secondPost.id },
          }),
        ).toMatchObject({
          scheduledAt: new Date(input.changes[1].scheduledAt),
        });
        expect(await current()).toMatchObject({
          scheduledAt: post.scheduledAt,
          telegramScheduledMessageIds: post.telegramScheduledMessageIds,
        });
        return;
      }
      const claim = await claimNativeReschedule(db as never);
      expect(claim?.vpOperationId).toBe(group.id);
      const cancelled = await vpService.cancel(actorId, plan.id, group.id);
      expect(cancelled).toMatchObject({
        status: 'RUNNING',
        canCancel: false,
        total: 2,
      });
      expect(cancelled.items!.map((item) => item.status).sort()).toEqual([
        'CANCELLED',
        'RUNNING',
      ]);
      expect(
        await db.telegramManagedPost.count({
          where: { workspaceId, status: 'SCHEDULED' },
        }),
      ).toBe(2);
    },
  );

  it('rejects scheduled ID aliases at admission and after admission without cancelling', async () => {
    const aliasChannel = await db.telegramChannel.create({
      data: {
        workspaceId,
        title: 'Canonical destination alias',
        telegramChatId: `-100${chatId}`,
        assignedMemberId: post.assignedMemberId,
        autoSyncEnabled: false,
      },
    });
    const createAlias = () =>
      db.telegramManagedPost.create({
        data: {
          workspaceId,
          telegramChannelId: aliasChannel.id,
          assignedMemberId: post.assignedMemberId,
          title: 'Other linked record',
          text: 'Same scheduled ID',
          status: 'SCHEDULED',
          scheduleMode: 'TELEGRAM_NATIVE',
          telegramRemoteStatus: 'SCHEDULED',
          scheduledAt: post.scheduledAt,
          telegramScheduledMessageIds: post.telegramScheduledMessageIds,
          sourceType: 'MTPROTO',
          sourceId,
          nativeTelegramChatId: `-100${chatId}`,
          nativeTelegramUserId: post.nativeTelegramUserId,
          origin: 'SYSTEM',
        },
      });
    const alias = await createAlias();
    await expect(admit()).rejects.toMatchObject({ status: 409 });
    expect(
      await db.telegramManagedPostNativeRescheduleOperation.count({
        where: { workspaceId },
      }),
    ).toBe(0);
    await db.telegramManagedPost.delete({ where: { id: alias.id } });
    const accepted = await admit();
    await createAlias();
    await worker.processNext();
    expect(dispatches).toBe(0);
    expect((await detail(accepted.clientCommandId)).status).not.toBe('SUCCESS');
    expect((await current()).telegramScheduledMessageIds).toEqual(
      post.telegramScheduledMessageIds,
    );
  });

  it('refuses a changed original revision without dispatch', async () => {
    const accepted = await admit();
    await db.telegramManagedPost.update({
      where: { id: post.id },
      data: { title: 'Changed after admission' },
    });
    await worker.processNext();
    expect((await detail(accepted.clientCommandId)).status).toBe('FAILED');
    expect(dispatches).toBe(0);
    expect((await current()).scheduledAt).toEqual(post.scheduledAt);
  });

  it('cancels only an untouched pending command', async () => {
    const accepted = await admit();
    expect(
      (
        await service.cancel(
          actorId,
          post.telegramChannelId,
          post.id,
          accepted.clientCommandId,
        )
      ).status,
    ).toBe('CANCELLED');
    expect(await worker.processNext()).toBe(false);
    expect(dispatches).toBe(0);
  });

  it('retries a prepared command without changing its original revision', async () => {
    const accepted = await admit();
    failure = 'BEFORE_EFFECT';
    await worker.processNext();
    expect((await detail(accepted.clientCommandId)).status).toBe('PENDING');
    expect((await current()).updatedAt).toEqual(post.updatedAt);
    await db.telegramManagedPostNativeRescheduleOperation.update({
      where: { id: accepted.id },
      data: { dueAt: new Date(0) },
    });
    failure = 'NONE';
    await restartedWorker.processNext();
    expect((await detail(accepted.clientCommandId)).status).toBe('SUCCESS');
    expect(dispatches).toBe(1);
  });

  it('retains uncertain cancellation and does not repeat it after restart', async () => {
    const accepted = await admit();
    failure = 'AFTER_CANCEL';
    await worker.processNext();
    expect((await detail(accepted.clientCommandId)).status).toBe('UNKNOWN');
    expect((await current()).deliveryClaimOwner).toBe(
      nativeRescheduleOwner(accepted.id),
    );
    expect(await restartedWorker.processNext()).toBe(false);
    expect(dispatches).toBe(1);
    await expect(admit()).rejects.toMatchObject({ status: 409 });
  });

  it('recovers an acknowledged replacement using exact remote evidence without redispatch', async () => {
    const accepted = await admit();
    failure = 'AFTER_ACK';
    await worker.processNext();
    expect((await detail(accepted.clientCommandId)).status).toBe('UNKNOWN');
    const owner = `reconcile:${randomUUID()}`;
    const claimed = await db.telegramManagedPost.update({
      where: { id: post.id },
      data: {
        deliveryClaimOwner: owner,
        deliveryClaimExpiresAt: new Date(Date.now() + 60_000),
      },
    });
    const queue = [
      {
        id: newMessageIds[0],
        date: scheduledAt.toISOString(),
        text: post.text,
        hasMedia: false,
      },
    ];
    await db.telegramChannel.update({
      where: { id: post.telegramChannelId },
      data: { telegramChatId: String(+chatId + 1) },
    });
    await expect(
      recoverAcknowledgedNativeReplacement({
        prisma: second as never,
        post: claimed,
        owner,
        queuesBySource: new Map([[sourceId, queue]]) as never,
      }),
    ).rejects.toThrow();
    expect((await detail(accepted.clientCommandId)).status).toBe('UNKNOWN');
    expect((await current()).scheduledAt).toEqual(post.scheduledAt);
    await db.telegramChannel.update({
      where: { id: post.telegramChannelId },
      data: { telegramChatId: chatId },
    });
    await expect(
      recoverAcknowledgedNativeReplacement({
        prisma: second as never,
        post: claimed,
        owner,
        queuesBySource: new Map([[sourceId, queue]]) as never,
      }),
    ).resolves.toBe(true);
    const projection = await current();
    expect(await detail(accepted.clientCommandId)).toMatchObject({
      status: 'SUCCESS',
      resultRevision: projection.updatedAt.toISOString(),
      resultMessageIds: newMessageIds,
    });
    expect(dispatches).toBe(1);
  });
});
