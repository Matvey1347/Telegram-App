import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, WorkspaceRole } from '@prisma/client';
import { Api, type TelegramClient } from 'telegram';
import { ChatAdminRequiredError } from 'telegram/errors';
import { returnBigInt } from 'telegram/Helpers';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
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
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    secondDb = new PrismaClient({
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
    'partial ACK',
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
              outcome: 'PREPARED',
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
            return new Api.UpdateShort({
              date: 1,
              update: new Api.UpdateDeleteScheduledMessages({
                peer: telegramPeer,
                messages: scenario === 'partial ACK' ? [812] : [812, 813],
                sentMessages:
                  scenario === 'publication mapping'
                    ? [901, 902]
                    : scenario === 'empty publication mapping'
                      ? []
                      : undefined,
              }),
            });
          },
        };
        const mtproto = new TelegramMtprotoClient();
        jest
          .spyOn(mtproto, 'createClient')
          .mockResolvedValue(remote as unknown as TelegramClient);
        jest.spyOn(mtproto, 'closeClient').mockResolvedValue(undefined);
        jest
          .spyOn(mtproto, 'resolveStoredChannel')
          .mockResolvedValue({ peer, channel: { isCreator: true } } as never);
        const approvals = new Set<string>();
        const requireWorkspaceRole = jest
          .fn()
          .mockResolvedValue({ workspaceId: workspace.id });
        const makeOperator = (prisma: PrismaClient) =>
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
            mtproto,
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
        const operator = makeOperator(db);
        const preview = await operator.preview(user.id, channel.id, post.id);
        expect(requireWorkspaceRole).toHaveBeenCalledWith(user.id, [
          WorkspaceRole.owner,
        ]);
        const { expectedClaim, expectedRevision, approvedFingerprint } =
          preview;
        const execute = () =>
          operator.withdraw(user.id, channel.id, post.id, {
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
          return;
        }
        expect(newAttempts).toBe(1);

        const saved = await db.telegramManagedPost.findUniqueOrThrow({
          where: { id: post.id },
        });
        if (scenario !== 'exact ACK with old DELETE arriving later') {
          expect(saved).toMatchObject({
            scheduleMode: 'TELEGRAM_NATIVE',
            deliveryClaimOwner: expect.stringMatching(
              /^native-cancel:operator:/,
            ),
          });
          expect(
            (
              await db.telegramManagedPostLegacyWithdrawal.findUniqueOrThrow({
                where: { postId: post.id },
              })
            ).evidence,
          ).toMatchObject({
            outcome:
              scenario === 'definitive rejection'
                ? 'REJECTED'
                : scenario === 'exact ACK but ID still visible'
                  ? 'ACKED'
                  : 'PREPARED',
          });
          await expect(execute()).rejects.toMatchObject({ status: 409 });
          expect(newAttempts).toBe(1);
          return;
        }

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
