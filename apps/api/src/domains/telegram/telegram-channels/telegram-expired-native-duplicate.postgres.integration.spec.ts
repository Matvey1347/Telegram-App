import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import type { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { TelegramExpiredNativeDuplicateService } from './telegram-expired-native-duplicate.service';
import { TelegramRemoteScheduledPostImportService } from './telegram-remote-scheduled-post-import.service';
import { withdrawnScheduledMessageIds } from './telegram-scheduled-import-withdrawals';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;
integration('Expired native duplicate with PostgreSQL', () => {
  let db: PrismaClient;
  beforeAll(async () => {
    const url = new URL(connectionString!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !['postgresql:', 'postgres:'].includes(url.protocol)
    )
      throw new Error('Local database required');
    db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }),
    });
    await db.$connect();
  });
  afterAll(() => db?.$disconnect());

  it.each(['acknowledged', 'unknown'])(
    'fences concurrent expired duplicate requests in PostgreSQL (%s)',
    async (outcome) => {
      const user = await db.user.create({
        data: {
          email: `${randomUUID()}@example.invalid`,
          name: 'Owner',
          passwordHash: 'fixture',
        },
      });
      const workspace = await db.workspace.create({
        data: { name: 'Expired native test' },
      });
      try {
        const member = await db.workspaceMember.create({
          data: { workspaceId: workspace.id, userId: user.id, role: 'owner' },
        });
        const channel = await db.telegramChannel.create({
          data: {
            workspaceId: workspace.id,
            assignedMemberId: member.id,
            title: 'Fixture',
            telegramChatId: '512',
            autoSyncEnabled: false,
          },
        });
        const importedGroup = await db.postGroup.create({
          data: {
            workspaceId: workspace.id,
            telegramChannelId: channel.id,
            title: 'Imported',
            createdByMemberId: member.id,
          },
        });
        const scheduledAt = new Date('2026-01-01T10:00:00Z');
        const scheduled = {
          id: '101',
          date: scheduledAt.toISOString(),
          text: 'Fixture caption',
          html: 'Fixture caption',
          hasMedia: false,
          cancellationContentIdentity: 'exact-duplicate-content',
          cancellationPayload: 'photo-fixture',
        };
        const published = {
          ...scheduled,
          id: '907',
          date: '2026-01-01T10:00:31.000Z',
          cancellationIdentity: 'published-exact-photo',
        };
        const post = await db.telegramManagedPost.create({
          data: {
            workspaceId: workspace.id,
            telegramChannelId: channel.id,
            assignedMemberId: member.id,
            title: 'Fixture caption',
            text: scheduled.text,
            origin: 'TELEGRAM',
            remoteImportKey: 'message:101',
            status: 'SCHEDULED',
            sourceType: 'MTPROTO',
            sourceId: 'original',
            telegramRemoteStatus: 'SCHEDULED',
            telegramScheduledMessageIds: ['101'],
            scheduledAt,
          },
        });
        const approvals = new Set<string>();
        let releaseImport!: () => void;
        let sawStaleJournal!: () => void;
        const staleJournalRead = new Promise<void>((resolve) => {
          sawStaleJournal = resolve;
        });
        const unpauseImport = new Promise<void>((resolve) => {
          releaseImport = resolve;
        });
        const normalize = jest.fn().mockResolvedValue(undefined);
        const importer = new TelegramRemoteScheduledPostImportService(
          {
            telegramManagedPost: db.telegramManagedPost,
            telegramManagedPostLegacyWithdrawal: {
              findMany: async (
                ...args: Parameters<
                  typeof db.telegramManagedPostLegacyWithdrawal.findMany
                >
              ) => {
                const observed =
                  await db.telegramManagedPostLegacyWithdrawal.findMany(
                    ...args,
                  );
                sawStaleJournal();
                await unpauseImport;
                return observed;
              },
            },
            $transaction: db.$transaction.bind(db),
          } as never,
          { getScheduledHistory: async () => [scheduled] } as never,
          { info: jest.fn() } as never,
          { ensurePostGroupSystemColumnsAvailable: jest.fn() } as never,
          {
            mtprotoChannelReference: () => ({ telegramChatId: '512' }),
            accountCredentials: () => ({}),
          } as never,
          { sameImageUrls: () => true } as never,
          {
            ensureTelegramImportedSystemGroup: async () => importedGroup,
            normalizePostGroupNumbering: normalize,
          } as never,
          {} as never,
        );
        const staleImport =
          outcome === 'acknowledged'
            ? importer.syncRemoteScheduledManagedPosts({
                workspaceId: workspace.id,
                channelId: channel.id,
                channel: { telegramChatId: '512', username: null },
                assignedMemberId: member.id,
                account: { id: 'alternate', telegramUserId: '42' } as never,
              })
            : null;
        if (staleImport) await Promise.race([staleJournalRead, staleImport]);

        const mtproto = {
          getScheduledHistory: async () => [scheduled],
          getPublishedIdentity: async () => published,
          deleteScheduledPost: jest.fn(
            async (
              request: Parameters<
                TelegramMtprotoClient['deleteScheduledPost']
              >[0],
            ) => {
              request.verifyBeforeDelete!([scheduled] as never);
              await request.operatorWithdrawal!.markDispatching();
              const journal =
                await db.telegramManagedPostLegacyWithdrawal.findUniqueOrThrow({
                  where: { postId: post.id },
                });
              expect(journal.evidence).toMatchObject({
                outcome: 'DISPATCHING',
              });
              if (outcome === 'unknown') throw new Error('fixture lost ACK');
              await request.operatorWithdrawal!.recordDeletionAck();
              releaseImport();
              await staleImport;
              request.operatorWithdrawal!.expiredDuplicate!.verifyPublished(
                published as never,
              );
            },
          ),
        };
        const service = new TelegramExpiredNativeDuplicateService(
          db as never,
          {
            requireWorkspaceRole: async () => ({ workspaceId: workspace.id }),
          } as never,
          {
            connectedAccount: async () => ({ telegramUserId: '41' }),
            mtprotoChannelReference: () => ({ telegramChatId: '512' }),
            accountCredentials: () => ({}),
          } as never,
          mtproto as never,
          approvals,
        );
        const preview = await service.preview(
          user.id,
          channel.id,
          post.id,
          '907',
        );
        approvals.add(preview.approvalDigest);
        const input = {
          publishedId: '907',
          expectedRevision: preview.expectedRevision,
          approvedFingerprint: preview.approvedFingerprint,
        };
        const invoke = () =>
          service.withdraw(user.id, channel.id, post.id, input);
        const raced = await Promise.allSettled([invoke(), invoke()]);
        expect(mtproto.deleteScheduledPost).toHaveBeenCalledTimes(1);
        const row = await db.telegramManagedPost.findUniqueOrThrow({
          where: { id: post.id },
          include: { legacyWithdrawal: true },
        });
        const scope = {
          workspaceId: workspace.id,
          channelId: channel.id,
          telegramUserId: '42',
          telegramChatId: '512',
        };
        await expect(
          withdrawnScheduledMessageIds(
            db as never,
            [scheduled] as never,
            scope,
          ),
        ).resolves.toEqual(new Set(['101']));
        if (outcome === 'acknowledged') {
          expect(normalize).not.toHaveBeenCalled();
          expect(
            raced.filter(({ status }) => status === 'fulfilled'),
          ).toHaveLength(1);
          expect(row).toMatchObject({
            deliveryClaimOwner: null,
            telegramScheduledMessageIds: [],
            remoteImportKey: 'message:101',
            status: 'FAILED',
            legacyWithdrawal: {
              evidence: { outcome: 'FINALIZED', publishedId: '907' },
            },
          });
        } else {
          expect(raced.every(({ status }) => status === 'rejected')).toBe(true);
          await expect(invoke()).rejects.toThrow('No eligible');
          expect(row).toMatchObject({
            deliveryClaimOwner: expect.stringMatching(
              /^expired-native-duplicate:/,
            ),
            telegramScheduledMessageIds: ['101'],
            legacyWithdrawal: { evidence: { outcome: 'DISPATCHING' } },
          });
        }
      } finally {
        await db.workspace.delete({ where: { id: workspace.id } });
        await db.user.delete({ where: { id: user.id } });
      }
    },
  );
});
