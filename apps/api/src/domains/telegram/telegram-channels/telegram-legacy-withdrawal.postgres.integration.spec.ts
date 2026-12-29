import { TelegramRemoteScheduledPostImportService } from './telegram-remote-scheduled-post-import.service';
import { TelegramManagedPostRemoteSyncService } from './telegram-managed-post-remote-sync.service';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, WorkspaceRole } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { Api, type TelegramClient } from 'telegram';
import { BinaryReader } from 'telegram/extensions';
import { ChatAdminRequiredError } from 'telegram/errors';
import { returnBigInt } from 'telegram/Helpers';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { TelegramManagedPostDeletionService } from './telegram-managed-post-deletion.service';
import { TelegramLegacyWithdrawalService } from './telegram-legacy-withdrawal.service';
import { TelegramManagedPostIdentityService } from './telegram-managed-post-identity.service';
import { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';
import { TelegramManagedPostReconciliationService } from './telegram-managed-post-reconciliation.service';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Operator legacy native withdrawal with PostgreSQL', () => {
  let db: PrismaClient;
  let secondDb: PrismaClient;

  beforeAll(async () => {
    const target = new URL(connectionString!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
      !['postgresql:', 'postgres:'].includes(target.protocol)
    )
      throw new Error('Legacy withdrawal tests require local PostgreSQL.');
    db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    secondDb = testPrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    await Promise.all([db.$connect(), secondDb.$connect()]);
  });

  afterAll(async () => {
    await Promise.all([db?.$disconnect(), secondDb?.$disconnect()]);
  });

  it.each([
    'exact ACK with old DELETE arriving later',
    'old DELETE wins',
    'publication mapping',
    'empty publication mapping',
    'sender changed',
    'snapshot changed after claim',
    'final queue read interrupted',
    'deadline reached after dispatch CAS',
    'partial ACK',
    'split ACK',
    'duplicate ACK updates',
    'duplicate acknowledged ID',
    'readback fails after ACK',
    'exact ACK but ID still visible',
    'definitive rejection',
    'stale approval',
  ] as const)(
    'keeps Bot API admission tied to the exact withdrawal (%s)',
    async (scenario) => {
      const user = await db.user.create({
        data: {
          email: `${randomUUID()}@example.invalid`,
          name: 'Owner',
          passwordHash: 'fixture',
        },
      });
      const workspace = await db.workspace.create({
        data: { name: 'Legacy fixture' },
      });
      try {
        const member = await db.workspaceMember.create({
          data: { workspaceId: workspace.id, userId: user.id, role: 'owner' },
        });
        const schedule = await db.telegramPublicationSchedule.create({
          data: {
            workspaceId: workspace.id,
            name: 'Organic schedule',
            slots: {
              create: { title: 'Daily', time: '09:10', kind: 'CONTENT' },
            },
          },
          include: { slots: true },
        });
        const channel = await db.telegramChannel.create({
          data: {
            workspaceId: workspace.id,
            assignedMemberId: member.id,
            title: 'Operator fixture',
            telegramChatId: '512',
            autoSyncEnabled: false,
          },
        });
        const legacyClaim = `native-cancel:${randomUUID()}`;
        const scheduledAt = new Date(
          Math.floor(Date.now() / 1000) * 1000 + 300_000,
        );
        const post = await db.telegramManagedPost.create({
          data: {
            workspaceId: workspace.id,
            telegramChannelId: channel.id,
            assignedMemberId: member.id,
            title: 'Original schedule',
            text: 'Original',
            status: 'SCHEDULED',
            scheduleMode: 'TELEGRAM_NATIVE',
            telegramRemoteStatus: 'SCHEDULED',
            sourceType: 'MTPROTO',
            sourceId: 'original-account',
            telegramScheduledMessageIds: ['812', '813'],
            scheduledAt,
            publicationSlotId: schedule.slots[0].id,
            deliveryClaimOwner: legacyClaim,
            deliveryClaimExpiresAt: new Date('9999-12-31T00:00:00Z'),
            botApiConversionIntent: {
              sourceId: 'bot',
              text: 'Prepared caption',
            },
          },
        });
        const channelId = returnBigInt(512);
        const peer = new Api.InputPeerChannel({
          channelId,
          accessHash: returnBigInt(1),
        });
        const telegramPeer = new Api.PeerChannel({ channelId });
        const message = (id: number) =>
          new Api.Message({
            id,
            peerId: telegramPeer,
            date: scheduledAt.getTime() / 1000,
            message: 'Original',
          });
        const queue = new Map([812, 813].map((id) => [id, message(id)]));
        let newAttempts = 0;
        let failedReadback = false;
        let interruptedFinalRead = false;
        let interruptedEvidence: unknown;
        let oldDeletedAfterAck: number | undefined;
        const remote = {
          getMe: () =>
            Promise.resolve(
              new Api.User({
                id: returnBigInt(scenario === 'sender changed' ? 42 : 41),
                self: true,
              }),
            ),
          invoke: async (request: unknown) => {
            if (request instanceof Api.messages.GetScheduledHistory) {
              if (
                newAttempts &&
                scenario === 'exact ACK with old DELETE arriving later'
              ) {
                oldDeletedAfterAck = [812, 813].filter((id) =>
                  queue.delete(id),
                ).length;
              }
              if (
                scenario === 'final queue read interrupted' &&
                !interruptedFinalRead
              ) {
                const journal =
                  await secondDb.telegramManagedPostLegacyWithdrawal.findUnique(
                    {
                      where: { postId: post.id },
                    },
                  );
                if (journal) {
                  interruptedFinalRead = true;
                  interruptedEvidence = journal.evidence;
                  throw new Error('Failure during final queue read');
                }
              }
              if (
                scenario === 'snapshot changed after claim' &&
                (await secondDb.telegramManagedPostLegacyWithdrawal.findUnique({
                  where: { postId: post.id },
                }))
              ) {
                queue.set(
                  812,
                  new Api.Message({
                    id: 812,
                    peerId: telegramPeer,
                    date: scheduledAt.getTime() / 1000,
                    message: 'Edited after approval',
                  }),
                );
              }
              if (
                newAttempts &&
                scenario === 'readback fails after ACK' &&
                !failedReadback
              ) {
                failedReadback = true;
                throw new Error('Failure during absence read');
              }
              return { messages: [...queue.values()] };
            }
            if (!(request instanceof Api.messages.DeleteScheduledMessages))
              throw new Error('Unexpected mocked RPC');
            newAttempts++;
            expect(request.id).toEqual([812, 813]);
            const live = await secondDb.telegramManagedPost.findUniqueOrThrow({
              where: { id: post.id },
            });
            expect(live.deliveryClaimOwner).toMatch(/^native-cancel:operator:/);
            expect(
              (
                await secondDb.telegramManagedPostLegacyWithdrawal.findUniqueOrThrow(
                  {
                    where: { postId: post.id },
                  },
                )
              ).evidence,
            ).toMatchObject({
              target: { sourceId: 'bot', text: 'Prepared caption' },
              outcome: 'DISPATCHING',
              operatorWithdrawal: {
                originalSourceId: 'original-account',
                scheduledAt: scheduledAt.toISOString(),
              },
            });
            expect(
              await secondDb.telegramManagedPostRevision.count({
                where: { telegramManagedPostId: post.id },
              }),
            ).toBe(1);
            if (scenario === 'definitive rejection')
              throw new ChatAdminRequiredError({ request });
            if (scenario === 'old DELETE wins') {
              queue.clear();
              return new Api.UpdatesTooLong();
            }
            if (scenario !== 'exact ACK but ID still visible') queue.clear();
            const deletion = (ids: number[], sentMessages?: number[]) =>
              new Api.UpdateDeleteScheduledMessages({
                peer: telegramPeer,
                messages: ids,
                sentMessages,
              });
            if (
              scenario === 'split ACK' ||
              scenario === 'duplicate ACK updates'
            )
              return new Api.Updates({
                updates:
                  scenario === 'split ACK'
                    ? [deletion([812]), deletion([813])]
                    : [deletion([812, 813]), deletion([812, 813])],
                users: [],
                chats: [],
                date: 1,
                seq: 1,
              });
            const update = deletion(
              scenario === 'partial ACK'
                ? [812]
                : scenario === 'duplicate acknowledged ID'
                  ? [812, 813, 812]
                  : [812, 813],
              scenario === 'publication mapping'
                ? [901, 902]
                : scenario === 'empty publication mapping'
                  ? []
                  : undefined,
            );
            const batch = {
              updates: [update],
              users: [],
              chats: [],
              date: 1,
              seq: 1,
            };
            const response =
              scenario === 'exact ACK with old DELETE arriving later'
                ? new Api.UpdatesCombined({ ...batch, seqStart: 1 })
                : scenario === 'readback fails after ACK'
                  ? new Api.Updates(batch)
                  : new Api.UpdateShort({ date: batch.date, update });
            return new BinaryReader(response.getBytes()).tgReadObject();
          },
        };
        const connect = () => {
          const mtproto = new TelegramMtprotoClient();
          jest
            .spyOn(mtproto, 'createClient')
            .mockResolvedValue(remote as unknown as TelegramClient);
          jest.spyOn(mtproto, 'closeClient').mockResolvedValue(undefined);
          jest
            .spyOn(mtproto, 'resolveStoredChannel')
            .mockResolvedValue({ peer, channel: { isCreator: true } } as never);
          return mtproto;
        };
        const mtproto = connect();
        const approvals = new Set<string>();
        const requireWorkspaceRole = jest
          .fn()
          .mockResolvedValue({ workspaceId: workspace.id });
        const makeOperator = (prisma: PrismaClient, transport = mtproto) =>
          new TelegramLegacyWithdrawalService(
            prisma as never,
            { requireWorkspaceRole } as never,
            {
              connectedAccount: () => Promise.resolve({ telegramUserId: '41' }),
              mtprotoChannelReference: (reference: unknown) => reference,
              accountCredentials: () => ({
                apiId: '1',
                apiHash: 'fixture',
                session: 'fixture',
              }),
              isProductionDeliveryRuntime: () => true,
              checkBotPublishingAccess: () => Promise.resolve(true),
            } as never,
            transport,
            {
              sourcesForChannel: () =>
                Promise.resolve([
                  {
                    sourceType: 'BOT',
                    sourceId: 'bot',
                    permissions: { canPostMessages: true },
                  },
                ]),
            } as never,
            new TelegramManagedPostPresentationService(
              new TelegramManagedPostIdentityService(prisma as never),
            ),
            new TelegramManagedPostRevisionStore(prisma as never),
            approvals,
          );
        let checkDeletedImport: (() => Promise<void>) | undefined;
        const operator = makeOperator(db);
        const preview = await operator.preview(user.id, channel.id, post.id);
        expect(requireWorkspaceRole).toHaveBeenCalledWith(user.id, [
          WorkspaceRole.owner,
        ]);
        const { expectedClaim, expectedRevision, approvedFingerprint } =
          preview;
        const execute = (service = operator) =>
          service.withdraw(user.id, channel.id, post.id, {
            expectedClaim,
            expectedTelegramUserId: preview.telegramUserId,
            expectedRevision,
            approvedFingerprint,
          });
        await expect(execute()).rejects.toMatchObject({ status: 403 });
        approvals.add(preview.approvalDigest);
        if (scenario === 'stale approval') {
          await db.telegramManagedPost.update({
            where: { id: post.id },
            data: { updatedAt: new Date(post.updatedAt.getTime() + 1000) },
          });
          await expect(execute()).rejects.toMatchObject({ status: 409 });
          expect(newAttempts).toBe(0);
          return;
        }

        if (scenario === 'deadline reached after dispatch CAS') {
          const dispatch = mtproto.deleteScheduledPost.bind(mtproto);
          const clock = jest.spyOn(Date, 'now');
          const transport = jest
            .spyOn(mtproto, 'deleteScheduledPost')
            .mockImplementationOnce((params) =>
              dispatch({
                ...params,
                operatorWithdrawal: {
                  ...params.operatorWithdrawal!,
                  markDispatching: async () => {
                    await params.operatorWithdrawal!.markDispatching();
                    clock.mockReturnValueOnce(scheduledAt.getTime());
                  },
                },
              }),
            );
          try {
            await expect(execute()).rejects.toMatchObject({ status: 409 });
          } finally {
            clock.mockRestore();
            transport.mockRestore();
          }
          expect(newAttempts).toBe(0);
          expect(
            await db.telegramManagedPostLegacyWithdrawal.findUniqueOrThrow({
              where: { postId: post.id },
            }),
          ).toMatchObject({
            evidence: { outcome: 'PREPARED' },
            owner: expect.stringMatching(/^native-cancel:operator:/),
          });
          await expect(
            execute(makeOperator(secondDb, connect())),
          ).resolves.toMatchObject({ postId: post.id });
          expect(newAttempts).toBe(1);
          return;
        }

        if (scenario === 'exact ACK with old DELETE arriving later') {
          const secondOperator = makeOperator(secondDb);
          const parallel = () =>
            secondOperator.withdraw(user.id, channel.id, post.id, {
              expectedClaim,
              expectedTelegramUserId: preview.telegramUserId,
              expectedRevision,
              approvedFingerprint,
            });
          const results = await Promise.allSettled([execute(), parallel()]);
          expect(
            results.filter((result) => result.status === 'fulfilled'),
          ).toHaveLength(1);
          expect(
            results.filter((result) => result.status === 'rejected'),
          ).toHaveLength(1);
        } else {
          await expect(execute()).rejects.toMatchObject({ status: 409 });
        }
        if (
          scenario === 'sender changed' ||
          scenario === 'snapshot changed after claim'
        ) {
          expect(newAttempts).toBe(0);
          expect(
            await db.telegramManagedPost.findUniqueOrThrow({
              where: { id: post.id },
            }),
          ).toMatchObject({
            scheduleMode: 'TELEGRAM_NATIVE',
            deliveryClaimOwner:
              scenario === 'sender changed'
                ? legacyClaim
                : expect.stringMatching(/^native-cancel:operator:/),
          });
          if (scenario === 'snapshot changed after claim') {
            await expect(
              execute(makeOperator(secondDb, connect())),
            ).rejects.toMatchObject({
              status: 409,
            });
            expect(newAttempts).toBe(0);
          }
          return;
        }
        if (scenario === 'final queue read interrupted') {
          const prepared =
            await secondDb.telegramManagedPostLegacyWithdrawal.findUniqueOrThrow(
              {
                where: { postId: post.id },
              },
            );
          expect(interruptedEvidence).toMatchObject({ outcome: 'PREPARED' });
          expect(prepared.evidence).toMatchObject({ outcome: 'PREPARED' });
          expect(newAttempts).toBe(0);
          const staleAck = () =>
            secondDb.telegramManagedPost.updateMany({
              where: { id: post.id, deliveryClaimOwner: legacyClaim },
              data: { deliveryClaimOwner: null },
            });
          await expect(staleAck()).resolves.toEqual({ count: 0 });
          const results = await Promise.allSettled([
            execute(makeOperator(secondDb, connect())),
            execute(makeOperator(db, connect())),
          ]);
          expect(
            results.filter((result) => result.status === 'fulfilled'),
          ).toEqual([
            {
              status: 'fulfilled',
              value: expect.objectContaining({ postId: post.id }),
            },
          ]);
          await expect(staleAck()).resolves.toEqual({ count: 0 });
        }
        expect(newAttempts).toBe(1);

        if (scenario === 'readback fails after ACK') {
          const staleSync = new TelegramManagedPostRemoteSyncService(
            secondDb as never,
            { info: jest.fn() } as never,
            new TelegramManagedPostIdentityService(secondDb as never),
            { invalidateTelegramChannelReadCache: jest.fn() } as never,
            {
              normalizedPlainText: (text: string) => text,
              appendFollowupTextMessageForImagesThenText: (
                _mode: string,
                messages: unknown[],
              ) => messages,
            } as never,
            new TelegramManagedPostRevisionStore(secondDb as never),
            {} as never,
            {
              load: async () => ({
                workspaceId: workspace.id,
                channel,
                account: { id: 'original-account' },
                posts: [{ ...post, deliveryClaimOwner: null }],
                scheduledSync: {
                  revivedScheduled: 0,
                  importedScheduled: 0,
                  remoteScheduledTotal: 0,
                },
                remote: { recentPublished: [] },
                publishedById: new Map(),
                scheduledById: new Map(),
              }),
            } as never,
          );
          // This sync saw the unclaimed native revision before the withdrawal.
          await expect(
            staleSync.syncManagedPosts(user.id, channel.id),
          ).resolves.toMatchObject({ missing: 0, updated: 0 });
          expect(
            (
              await secondDb.telegramManagedPostLegacyWithdrawal.findUniqueOrThrow(
                {
                  where: { postId: post.id },
                },
              )
            ).evidence,
          ).toMatchObject({ outcome: 'ACKED' });
          const restartedTransport = connect();
          const resumeDelete = jest.spyOn(
            restartedTransport,
            'deleteScheduledPost',
          );
          const resumeRead = jest.spyOn(
            restartedTransport,
            'getScheduledHistory',
          );
          const importGroup = await db.postGroup.create({
            data: {
              workspaceId: workspace.id,
              telegramChannelId: channel.id,
              title: 'Imported',
              createdByMemberId: member.id,
            },
          });
          const staleHistory = [812, 813].map((id) => ({
            id: String(id),
            date: scheduledAt.toISOString(),
            text: 'Original',
            html: '',
            hasMedia: false,
          }));
          const importHistory = jest.fn().mockResolvedValue(staleHistory);
          const ensureImportedGroup = jest
            .fn()
            .mockImplementationOnce(async () => {
              // Conversion projects after import fetched Telegram but before it reads local rows.
              await expect(
                execute(makeOperator(secondDb, restartedTransport)),
              ).resolves.toMatchObject({
                postId: post.id,
                scheduledAt,
                publicationSlotId: schedule.slots[0].id,
              });
              return importGroup;
            })
            .mockResolvedValue(importGroup);
          const importer = new TelegramRemoteScheduledPostImportService(
            db as never,
            { getScheduledHistory: importHistory } as never,
            { info: jest.fn() } as never,
            { ensurePostGroupSystemColumnsAvailable: jest.fn() } as never,
            {
              mtprotoChannelReference: (reference: unknown) => reference,
              accountCredentials: () => ({}),
            } as never,
            {} as never,
            {
              ensureTelegramImportedSystemGroup: ensureImportedGroup,
              normalizePostGroupNumbering: jest.fn(),
            } as never,
            {} as never,
          );
          const syncImport = (telegramUserId: string) =>
            importer.syncRemoteScheduledManagedPosts({
              workspaceId: workspace.id,
              channelId: channel.id,
              channel,
              assignedMemberId: member.id,
              account: { id: 'original-account', telegramUserId } as never,
            });
          await expect(syncImport('41')).resolves.toMatchObject({
            importedScheduled: 0,
            revivedScheduled: 0,
          });
          expect(
            await db.telegramManagedPost.count({
              where: { groupId: importGroup.id },
            }),
          ).toBe(0);
          importHistory.mockResolvedValueOnce([
            {
              ...staleHistory[0],
              date: new Date(scheduledAt.getTime() + 60_000).toISOString(),
            },
          ]);
          await expect(syncImport('41')).resolves.toMatchObject({
            importedScheduled: 1,
          });
          importHistory.mockResolvedValueOnce([staleHistory[1]]);
          await expect(syncImport('42')).resolves.toMatchObject({
            importedScheduled: 1,
          });
          checkDeletedImport = async () => {
            await db.telegramManagedPost.deleteMany({
              where: { groupId: importGroup.id },
            });
            const deletion = new TelegramManagedPostDeletionService(
              secondDb as never,
              { workspace: async () => workspace.id } as never,
              new TelegramManagedPostRevisionStore(secondDb as never),
              { findOne: async () => channel } as never,
              { normalizePostGroupNumbering: jest.fn() } as never,
              {} as never,
              {} as never,
            );
            ensureImportedGroup.mockImplementationOnce(async () => {
              // This sync holds the old Telegram result while the owner removes the converted post.
              const removed = await deletion.deleteManagedPostsBatch(
                user.id,
                channel.id,
                { postIds: [post.id] },
              );
              expect(removed.results[0].action).toBe('DELETED');
              return importGroup;
            });
            await expect(syncImport('41')).resolves.toMatchObject({
              importedScheduled: 0,
              revivedScheduled: 0,
            });
            expect(
              await db.telegramManagedPost.count({
                where: { workspaceId: workspace.id },
              }),
            ).toBe(0);
            expect(
              await db.telegramManagedPostLegacyWithdrawal.findUniqueOrThrow({
                where: { postId: post.id },
              }),
            ).toMatchObject({
              managedPostId: null,
              channelId: channel.id,
              evidence: { outcome: 'ACKED', absenceVerified: true },
            });
          };
          expect(resumeDelete).not.toHaveBeenCalled();
          expect(resumeRead).toHaveBeenCalledWith(
            expect.objectContaining({ expectedTelegramUserId: '41' }),
          );
          await expect(
            staleSync.syncManagedPosts(user.id, channel.id),
          ).resolves.toMatchObject({ missing: 0, updated: 0 });
          expect(newAttempts).toBe(1);
        }

        const saved = await db.telegramManagedPost.findUniqueOrThrow({
          where: { id: post.id },
        });
        if (
          scenario !== 'exact ACK with old DELETE arriving later' &&
          scenario !== 'readback fails after ACK' &&
          scenario !== 'final queue read interrupted'
        ) {
          expect(saved).toMatchObject({
            scheduleMode: 'TELEGRAM_NATIVE',
            deliveryClaimOwner: expect.stringMatching(
              /^native-cancel:operator:/,
            ),
          });
          await expect(execute()).rejects.toMatchObject({ status: 409 });
          const journal =
            await db.telegramManagedPostLegacyWithdrawal.findUniqueOrThrow({
              where: { postId: post.id },
            });
          expect(journal.evidence).toMatchObject({
            outcome:
              scenario === 'definitive rejection'
                ? 'REJECTED'
                : scenario === 'exact ACK but ID still visible'
                  ? 'ACKED'
                  : 'DISPATCHING',
          });
          if (scenario === 'old DELETE wins') {
            expect(queue.size).toBe(0);
            expect(journal.evidence).not.toHaveProperty('receipt');
            expect(
              await db.telegramManagedPost.findUniqueOrThrow({
                where: { id: post.id },
              }),
            ).toMatchObject({
              sourceType: 'MTPROTO',
              scheduleMode: 'TELEGRAM_NATIVE',
              deliveryClaimOwner: journal.owner,
              botApiConversionIntent: { sourceId: 'bot' },
            });
          }
          expect(newAttempts).toBe(1);
          return;
        }

        if (scenario === 'exact ACK with old DELETE arriving later')
          expect(oldDeletedAfterAck).toBe(0);
        expect(queue.size).toBe(0);
        expect(saved).toMatchObject({
          sourceType: 'BOT',
          sourceId: 'bot',
          text: 'Prepared caption',
          botOnlySchedule: true,
          scheduleMode: 'LOCAL',
          scheduledAt,
          publicationSlotId: schedule.slots[0].id,
          deliveryClaimOwner: null,
        });
        expect(
          (
            await db.telegramManagedPostLegacyWithdrawal.findUniqueOrThrow({
              where: { postId: post.id },
            })
          ).evidence,
        ).toMatchObject({
          outcome: 'ACKED',
          absenceVerified: true,
          receipt: { scheduledIds: ['812', '813'], sentMessagesPresent: false },
        });
        const dispatch = jest.fn().mockResolvedValue(true);
        const worker = new TelegramManagedPostReconciliationService(
          secondDb as never,
          {} as never,
          {} as never,
          {} as never,
          { isProductionDeliveryRuntime: () => true } as never,
          {} as never,
          {} as never,
          {} as never,
          {} as never,
          { dispatch } as never,
        );
        jest.useFakeTimers({
          now: scheduledAt,
          doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout'],
        });
        try {
          await expect(
            worker.publishDueLocallyScheduledManagedPosts(),
          ).resolves.toEqual({ considered: 1, published: 1, failed: 0 });
        } finally {
          jest.useRealTimers();
        }
        expect(dispatch).toHaveBeenCalledTimes(1);
        await checkDeletedImport?.();
      } finally {
        await db.telegramManagedPost.deleteMany({
          where: { workspaceId: workspace.id },
        });
        await db.workspace.delete({ where: { id: workspace.id } });
        await db.user.delete({ where: { id: user.id } });
      }
    },
  );
});
