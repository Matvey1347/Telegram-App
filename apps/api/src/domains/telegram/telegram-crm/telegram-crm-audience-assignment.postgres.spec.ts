import { setupAudienceFixture } from '../../../../test/crm-audience-fixture';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { TelegramChannelAdPricingReadService } from '../telegram-channels/telegram-channel-ad-pricing-read.service';
import { TelegramCrmAudienceAssignmentService } from './telegram-crm-audience-assignment.service';
import { TelegramCrmAudienceReconcileService } from './telegram-crm-audience-reconcile.service';
import { TelegramCrmAudienceOfferService } from './telegram-crm-audience-offer.service';
import { TelegramCrmTagCommandService } from './telegram-crm-tag-command.service';
import { TelegramCrmMessageStoreService } from './telegram-crm-message-store.service';
import { TelegramCrmAudienceMessageWorker } from './telegram-crm-audience-message-worker.service';
import { TelegramCrmMessageBatchWriter } from './telegram-crm-message-batch-writer.service';
import { TelegramCrmChatStore } from './telegram-crm-chat-store.service';
import { TelegramCrmManualSendService } from './telegram-crm-manual-send.service';
import { TelegramCrmAudienceBackfillService } from './telegram-crm-audience-backfill.service';
import { TelegramCrmAudienceBackfillJob } from './telegram-crm-audience-backfill-job.service';
import { TelegramCrmAudienceRepairService } from './telegram-crm-audience-repair.service';
import { TelegramCrmEventHub } from './telegram-crm-event-hub.service';
import { TelegramCrmSystemTagsService } from './telegram-crm-system-tags.service';
import { assignLeadsInternalTag } from './telegram-crm-leads-internal-tag';

const database = process.env.CRM_TAG_TEST_DATABASE_URL;
if (database) {
  const target = new URL(database);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
    !/(_qa_|_test$)/.test(target.pathname)
  ) {
    throw new Error(
      'CRM audience tests require an isolated local test database',
    );
  }
}

(database ? describe : describe.skip)(
  'audience assignment from an outgoing offer',
  () => {
    it.each([
      'automatic',
      'legacy-tag',
      'legacy-protection',
      'conflicted-pending',
      'notify',
      'manual',
      'manual-remove',
      'list-unchanged',
      'merge',
      'merge-deleted',
      'merge-priced',
      'merge-remove',
      'merge-bulk',
      'merge-same-legacy',
      'merge-same-manual',
      'merge-newer',
      'promote',
      'promote-deleted',
      'promote-priced',
      'promote-remove',
      'promote-bulk',
      'promote-same-legacy',
      'promote-newer',
      'peer-newer',
      'peer-attach',
      'peer-attach-remove',
      'legacy-attach',
      'delivery',
      'worker-failure',
      'batch',
      'batch-edit',
      'chat',
      'send',
      'race',
      'manual-race',
      'newer-price',
      'edited-price',
      'backfill',
      'backfill-failure',
      'backfill-job',
      'backfill-resume',
      'backfill-concurrent',
      'late-tags',
      'system-tags',
      'internal-tag',
      'linked-legacy',
      'linked-no-price',
      'rollout',
      'repair',
    ])('respects the audience choice after user deletion: %s', async (mode) => {
      const db = testPrismaClient({
        adapter: new PrismaPg({ connectionString: database! }),
      });
      const workspaceId = `zz-304-${randomUUID()}`;
      const userId = `zz-user-${randomUUID()}`;
      try {
        const { contact, internal, external, account, conversation, input } =
          await setupAudienceFixture(db, workspaceId, userId, mode);
        if (mode === 'peer-attach-remove' || mode === 'promote-remove') {
          const attached = await db.telegramCrmConversation.findFirstOrThrow({
            where: { workspaceId, telegramDialogId: '456' },
          });
          if (mode === 'peer-attach-remove')
            await new TelegramCrmAudienceReconcileService(db as never).process(
              workspaceId,
              attached.id,
            );
          const current = await db.telegramCrmConversation.findUniqueOrThrow({
            where: { id: attached.id },
          });
          expect(current.audienceSuppressed).toBe(false);
        }
        let message: { id: string };
        if (
          mode === 'delivery' ||
          mode === 'worker-failure' ||
          mode === 'race' ||
          mode === 'manual-race'
        ) {
          const store = new TelegramCrmMessageStoreService(db as never);
          if (mode === 'worker-failure')
            await store.store({
              ...input,
              telegramMessageId: '2',
              text: 'bad реклама 48 годин 999',
            });
          message = await store.store(input);
        } else if (mode === 'batch' || mode === 'batch-edit') {
          const writer = new TelegramCrmMessageBatchWriter({
            emit: jest.fn(),
          } as never);
          if (mode === 'batch-edit')
            await db.telegramCrmMessage.create({
              data: { ...input, text: 'hello' },
            });
          const stored = await db.$transaction((tx) =>
            writer.store(
              tx,
              { workspaceId, accountId: account.id },
              [
                {
                  conversation: { id: conversation.id, contactId: contact.id },
                  message: {
                    telegramMessageId: 1,
                    telegramUserId: '123',
                    direction: 'OUTBOUND',
                    text: input.text,
                    sentAt: new Date(input.sentAt),
                    editedAt:
                      mode === 'batch-edit' ? new Date('2025-01-02') : null,
                    contentMetadata: null,
                  },
                },
              ],
              'history',
            ),
          );
          message = (
            mode === 'batch-edit' ? stored.editedMessages : stored.created
          )![0];
        } else if (mode === 'chat') {
          const chat = new TelegramCrmChatStore(
            db as never,
            { emit: jest.fn() } as never,
          );
          message = await chat.confirmed(
            { ...conversation, contact: null } as never,
            {
              telegramMessageId: 1,
              telegramUserId: '123',
              direction: 'OUTBOUND',
              text: input.text,
              sentAt: new Date(input.sentAt),
              editedAt: null,
              contentMetadata: null,
            },
            'unused',
          );
        } else if (mode === 'send') {
          await db.user.create({
            data: {
              id: userId,
              email: `${userId}@example.test`,
              name: 'ZZ',
              passwordHash: 'unused',
            },
          });
          const member = await db.workspaceMember.create({
            data: { workspaceId, userId },
          });
          const authorization = {
            require: jest
              .fn()
              .mockResolvedValue({ workspaceId, memberId: member.id }),
            requireOwnOrAny: jest.fn(),
            refresh: jest.fn(),
            scope: jest.fn().mockResolvedValue({}),
          };
          const remote = {
            telegramMessageId: 1,
            telegramUserId: '123',
            direction: 'OUTBOUND',
            text: input.text,
            sentAt: new Date(input.sentAt),
            editedAt: null,
            contentMetadata: null,
          };
          const runtime = {
            withAccountHandle: async (
              _w: string,
              _a: string,
              _p: string,
              fn: (handle: unknown) => Promise<unknown>,
            ) =>
              fn({
                resolvePrivatePeer: () =>
                  Promise.resolve({
                    telegramUserId: '123',
                    telegramAccessHash: '1',
                  }),
                sendText: () => Promise.resolve(remote),
              }),
          };
          const sender = new TelegramCrmManualSendService(
            db as never,
            authorization as never,
            runtime as never,
            { emit: jest.fn() } as never,
          );
          message = (
            await sender.send(userId, conversation.id, {
              text: input.text,
              clientIdempotencyKey: 'key',
            })
          ).message;
        } else {
          if (mode === 'backfill-failure')
            await db.telegramCrmMessage.create({
              data: {
                ...input,
                telegramMessageId: '2',
                text: 'bad реклама 48 годин 999',
                sentAt: new Date('2025-02-01'),
              },
            });
          message = await db.telegramCrmMessage.create({ data: input });
        }
        const pricing = new TelegramChannelAdPricingReadService(db as never);
        let classified!: () => void;
        let release!: () => void;
        const classifiedPromise = new Promise<void>((resolve) => {
          classified = resolve;
        });
        const releasePromise = new Promise<void>((resolve) => {
          release = resolve;
        });
        class DelayedOffer extends TelegramCrmAudienceOfferService {
          async classify(w: string, t: string, at: Date) {
            const result = await super.classify(w, t, at);
            classified();
            await releasePromise;
            return result;
          }
        }
        class FaultyOffer extends TelegramCrmAudienceOfferService {
          async classify(w: string, t: string, at: Date) {
            if (t.startsWith('bad')) throw new Error('test classifier failure');
            return super.classify(w, t, at);
          }
        }
        const offers =
          mode === 'race' || mode === 'manual-race'
            ? new DelayedOffer(db as never, pricing)
            : mode === 'worker-failure' || mode === 'backfill-failure'
              ? new FaultyOffer(db as never, pricing)
              : new TelegramCrmAudienceOfferService(db as never, pricing);
        const events = new TelegramCrmEventHub();
        const received: unknown[] = [];
        const subscription = events
          .workspace(workspaceId)
          .subscribe((event) => received.push(event));
        const service = new TelegramCrmAudienceAssignmentService(
          db as never,
          offers,
          undefined,
          events,
        );
        if (mode === 'edited-price') {
          expect(await service.process(workspaceId, message.id)).toBe(true);
          const chat = new TelegramCrmChatStore(
            db as never,
            { emit: jest.fn() } as never,
          );
          await chat.confirmed(
            { ...conversation, contact: null } as never,
            {
              telegramMessageId: 1,
              telegramUserId: '123',
              direction: 'OUTBOUND',
              text: 'Перший — 395 грн\nРеклама на 48 годин',
              sentAt: new Date(input.sentAt),
              editedAt: new Date('2025-01-02'),
              contentMetadata: null,
            },
            'unused',
          );
          const worker = new TelegramCrmAudienceMessageWorker(
            db as never,
            service,
          );
          await worker.drain();
          worker.onModuleDestroy();
          expect(await service.process(workspaceId, message.id)).toBe(false);
        } else if (mode === 'newer-price') {
          expect(await service.process(workspaceId, message.id)).toBe(true);
          const newer = await db.telegramCrmMessage.create({
            data: {
              ...input,
              telegramMessageId: '2',
              text: 'Перший — 395 грн\nРеклама на 48 годин',
              sentAt: new Date('2025-01-02'),
            },
          });
          expect(await service.process(workspaceId, newer.id)).toBe(true);
          expect(await service.process(workspaceId, message.id)).toBe(false);
        } else if (mode === 'repair') {
          const repair = new TelegramCrmAudienceRepairService(
            db as never,
            offers,
          );
          expect(
            await repair.repair(workspaceId, { contactId: contact.id }),
          ).toBe(true);
        } else if (mode === 'race' || mode === 'manual-race') {
          const worker = new TelegramCrmAudienceMessageWorker(
            db as never,
            service,
          );
          const running = worker.drain();
          await classifiedPromise;
          if (mode === 'race') {
            const chat = new TelegramCrmChatStore(
              db as never,
              { emit: jest.fn() } as never,
            );
            await chat.confirmed(
              { ...conversation, contact: null } as never,
              {
                telegramMessageId: 1,
                telegramUserId: '123',
                direction: 'OUTBOUND',
                text: 'hello',
                sentAt: new Date(input.sentAt),
                editedAt: new Date('2025-01-02'),
                contentMetadata: null,
              },
              'unused',
            );
          } else {
            await db.user.create({
              data: {
                id: userId,
                email: `${userId}@example.test`,
                name: 'ZZ',
                passwordHash: 'unused',
              },
            });
            const authorization = {
              require: jest
                .fn()
                .mockResolvedValue({ workspaceId, memberId: 'member' }),
              context: jest
                .fn()
                .mockResolvedValue({ workspaceId, memberId: 'member' }),
              scope: jest.fn().mockResolvedValue({}),
              can: jest.fn().mockResolvedValue(true),
              requireOwnOrAny: jest.fn(),
            };
            await new TelegramCrmTagCommandService(
              db as never,
              authorization as never,
            ).setTags(userId, contact.id, { tagIds: [external.id] });
            await db.user.delete({ where: { id: userId } });
          }
          release();
          await running;
        } else if (mode === 'linked-legacy' || mode === 'linked-no-price') {
          await db.telegramCrmConversationTagAssignment.create({
            data: {
              workspaceId,
              conversationId: conversation.id,
              tagId: internal.id,
              audienceSource: 'MANUAL',
            },
          });
          const job = new TelegramCrmAudienceBackfillJob(
            db as never,
            new TelegramCrmAudienceBackfillService(db as never, service),
          );
          await job.ensure(workspaceId);
          await job.runOne(workspaceId);
          job.onModuleDestroy();
          expect(
            await db.telegramAdvertiserTagAssignment.findMany({
              where: { workspaceId, advertiserId: contact.id },
              select: { tagId: true },
            }),
          ).toEqual([{ tagId: internal.id }]);
          const newer = await db.telegramCrmMessage.create({
            data: {
              ...input,
              telegramMessageId: '2',
              text: 'Перший — 395 грн\nРеклама на 48 годин',
              sentAt: new Date('2025-01-02'),
            },
          });
          expect(await service.process(workspaceId, newer.id)).toBe(false);
        } else if (mode === 'system-tags' || mode === 'internal-tag') {
          if (mode === 'system-tags') {
            await db.telegramAdvertiserTag.deleteMany({
              where: { workspaceId },
            });
            await new TelegramCrmSystemTagsService(
              db as never,
            ).ensureLocalContactTags(workspaceId, []);
          } else {
            await db.telegramAdvertiserTag.delete({
              where: { id: internal.id },
            });
            const other = await db.telegramAdvertiser.create({
              data: { workspaceId, displayName: 'ZZ other' },
            });
            await db.$transaction((tx) =>
              assignLeadsInternalTag(tx, workspaceId, { contactId: other.id }),
            );
          }
          const job = new TelegramCrmAudienceBackfillJob(
            db as never,
            new TelegramCrmAudienceBackfillService(db as never, service),
          );
          expect(await job.status(workspaceId)).not.toBeNull();
          await job.runOne(workspaceId);
          job.onModuleDestroy();
          const audience = await db.telegramAdvertiserTagAssignment.findMany({
            where: { workspaceId, advertiserId: contact.id },
            select: { tag: { select: { audienceKey: true } } },
          });
          expect(audience.map(({ tag }) => tag.audienceKey)).toEqual(['внут']);
        } else if (mode === 'late-tags') {
          await db.telegramAdvertiserTag.delete({ where: { id: external.id } });
          const authorization = {
            require: jest.fn().mockResolvedValue({ workspaceId }),
            context: jest.fn().mockResolvedValue({ workspaceId }),
            can: jest.fn().mockResolvedValue(true),
          };
          await new TelegramCrmTagCommandService(
            db as never,
            authorization as never,
          ).createTag(userId, { name: 'внеш' });
          const job = new TelegramCrmAudienceBackfillJob(
            db as never,
            new TelegramCrmAudienceBackfillService(db as never, service),
          );
          expect(await job.status(workspaceId)).not.toBeNull();
          await job.runOne(workspaceId);
          job.onModuleDestroy();
        } else if (mode === 'rollout') {
          const job = new TelegramCrmAudienceBackfillJob(
            db as never,
            new TelegramCrmAudienceBackfillService(db as never, service),
          );
          await job.activate();
          const row = await db.telegramCrmAudienceBackfillJob.findUniqueOrThrow(
            { where: { workspaceId } },
          );
          expect(row.startedAt!.getTime()).toBeGreaterThan(
            Date.now() + 14 * 60_000,
          );
          expect(row.leaseUntil).toEqual(row.startedAt);
          job.onModuleDestroy();
        } else if (
          mode === 'backfill-job' ||
          mode === 'backfill-resume' ||
          mode === 'backfill-concurrent'
        ) {
          if (mode === 'backfill-resume')
            await db.telegramCrmMessage.createMany({
              data: Array.from({ length: 50 }, (_, index) => ({
                ...input,
                telegramMessageId: String(index + 2),
                text: 'hello',
                sentAt: new Date('2025-02-01'),
              })),
            });
          const job = new TelegramCrmAudienceBackfillJob(
            db as never,
            new TelegramCrmAudienceBackfillService(db as never, service),
          );
          await job.ensure(workspaceId);
          if (mode === 'backfill-concurrent') {
            const other = new TelegramCrmAudienceBackfillJob(
              db as never,
              new TelegramCrmAudienceBackfillService(db as never, service),
            );
            await Promise.all([
              job.runOne(workspaceId),
              other.runOne(workspaceId),
            ]);
            other.onModuleDestroy();
          } else await job.runOne(workspaceId);
          if (mode === 'backfill-resume') {
            expect(await job.status(workspaceId)).toMatchObject({
              scanned: 50,
              finished: false,
            });
            const restarted = new TelegramCrmAudienceBackfillJob(
              db as never,
              new TelegramCrmAudienceBackfillService(db as never, service),
            );
            await restarted.runOne(workspaceId);
            restarted.onModuleDestroy();
          }
          expect(await job.status(workspaceId)).toMatchObject({
            scanned: mode === 'backfill-resume' ? 51 : 1,
            currentCpm: 1,
            finished: true,
          });
          await job.ensure(workspaceId);
          expect(await job.runOne(workspaceId)).toBe(false);
          job.onModuleDestroy();
        } else if (mode === 'backfill-failure') {
          const backfill = new TelegramCrmAudienceBackfillService(
            db as never,
            service,
          );
          expect(await backfill.page(workspaceId)).toMatchObject({
            scanned: 2,
            changed: 1,
            deferred: 1,
          });
        } else if (mode === 'backfill') {
          const backfill = new TelegramCrmAudienceBackfillService(
            db as never,
            service,
          );
          expect(await backfill.page(workspaceId)).toMatchObject({
            scanned: 1,
            changed: 1,
            currentCpm: 1,
          });
          expect(await backfill.page(workspaceId)).toMatchObject({
            scanned: 1,
            changed: 0,
            currentCpm: 1,
          });
        } else if (
          [
            'delivery',
            'worker-failure',
            'batch',
            'batch-edit',
            'chat',
            'send',
            'peer-attach',
            'peer-attach-remove',
            'legacy-attach',
            'peer-newer',
          ].includes(mode)
        ) {
          const worker = new TelegramCrmAudienceMessageWorker(
            db as never,
            service,
          );
          await worker.drain();
          worker.onModuleDestroy();
        } else {
          expect(await service.process(workspaceId, message.id)).toBe(
            ['automatic', 'legacy-tag', 'notify', 'list-unchanged'].includes(
              mode,
            ),
          );
        }
        if (mode === 'notify')
          expect(received).toContainEqual(
            expect.objectContaining({
              type: 'contact.updated',
              contactId: contact.id,
              tagsChanged: true,
            }),
          );
        subscription.unsubscribe();
        const tags = await db.telegramAdvertiserTagAssignment.findMany({
          where: { workspaceId, advertiserId: contact.id },
          select: { tagId: true },
        });
        const audienceIds = tags
          .map((tag) => tag.tagId)
          .filter((id) => id === internal.id || id === external.id);
        if (mode === 'system-tags' || mode === 'internal-tag') {
          // The original tags were deliberately deleted before the backfill.
        } else if (mode === 'conflicted-pending')
          expect(audienceIds.sort()).toEqual([internal.id, external.id].sort());
        else
          expect(audienceIds).toEqual(
            [
              'manual-remove',
              'merge-remove',
              'promote-remove',
              'peer-attach-remove',
            ].includes(mode)
              ? []
              : [
                  [
                    'automatic',
                    'legacy-tag',
                    'legacy-protection',
                    'notify',
                    'list-unchanged',
                    'delivery',
                    'worker-failure',
                    'batch',
                    'batch-edit',
                    'chat',
                    'send',
                    'backfill',
                    'backfill-failure',
                    'backfill-job',
                    'backfill-resume',
                    'backfill-concurrent',
                    'late-tags',
                    'linked-legacy',
                    'linked-no-price',
                    'merge-priced',
                    'merge-bulk',
                    'merge-newer',
                    'promote-priced',
                    'promote-bulk',
                    'promote-newer',
                    'peer-newer',
                    'peer-attach',
                    'legacy-attach',
                  ].includes(mode)
                    ? internal.id
                    : external.id,
                ],
          );
      } finally {
        await db.workspace.deleteMany({ where: { id: workspaceId } });
        await db.user.deleteMany({ where: { id: userId } });
        await db.user.deleteMany({ where: { id: `${userId}-merge` } });
        await db.$disconnect();
      }
    });

    it('lets a message edit commit while classification waits on its conversation', async () => {
      const db = testPrismaClient({
        adapter: new PrismaPg({ connectionString: database! }),
      });
      const workspaceId = `zz-lock-${randomUUID()}`;
      let release!: () => void;
      let locked!: () => void;
      const allowed = new Promise<void>((resolve) => {
        release = resolve;
      });
      const hasLock = new Promise<void>((resolve) => {
        locked = resolve;
      });
      let holder: Promise<unknown> | undefined;
      let processing: Promise<boolean> | undefined;
      try {
        await db.workspace.create({
          data: { id: workspaceId, name: 'ZZ lock' },
        });
        await db.telegramAdvertiserTag.createMany({
          data: ['внут', 'внеш'].map((audienceKey) => ({
            workspaceId,
            name: audienceKey,
            audienceKey,
          })),
        });
        const channel = await db.telegramChannel.create({
          data: {
            workspaceId,
            title: 'Перший',
            internalCpm: 200,
            adBaseCpm: 400,
            adBaseCurrency: 'UAH',
            createdAt: new Date('2024-01-01'),
          },
        });
        const post = await db.telegramPost.create({
          data: {
            workspaceId,
            telegramChannelId: channel.id,
            telegramMessageId: '1',
            postDate: new Date('2024-12-27'),
          },
        });
        await db.telegramPostMetricSnapshot.create({
          data: {
            telegramPostId: post.id,
            viewsCount: 1000,
            collectedAt: new Date('2024-12-29'),
          },
        });
        const account = await db.telegramUserAccountIntegration.create({
          data: {
            workspaceId,
            label: 'ZZ',
            apiId: '0',
            apiHashEncrypted: 'ZZ',
            apiHashIv: 'ZZ',
            apiHashAuthTag: 'ZZ',
          },
        });
        const peer = await db.telegramCrmPeer.create({
          data: { workspaceId, telegramUserId: '789' },
        });
        const conversation = await db.telegramCrmConversation.create({
          data: {
            workspaceId,
            telegramCrmPeerId: peer.id,
            mtprotoAccountId: account.id,
            telegramDialogId: '789',
          },
        });
        const message = await db.telegramCrmMessage.create({
          data: {
            workspaceId,
            conversationId: conversation.id,
            mtprotoAccountId: account.id,
            telegramMessageId: '1',
            direction: 'OUTBOUND',
            origin: 'TELEGRAM_SYNC',
            sentAt: new Date('2025-01-01'),
            text: 'Перший — 205 грн\nРеклама на 48 годин',
          },
        });
        const offer = new TelegramCrmAudienceOfferService(
          db as never,
          new TelegramChannelAdPricingReadService(db as never),
        );
        const assignment = new TelegramCrmAudienceAssignmentService(
          db as never,
          offer,
        );
        holder = db.$transaction(
          async (tx) => {
            await tx.$queryRaw`SELECT "id" FROM "TelegramCrmConversation" WHERE "id" = ${conversation.id} FOR UPDATE`;
            locked();
            await allowed;
            await tx.telegramCrmMessage.update({
              where: { id: message.id },
              data: { text: 'changed' },
            });
          },
          { timeout: 15_000 },
        );
        await hasLock;
        processing = assignment.process(workspaceId, message.id);
        let waiting = false;
        for (let attempt = 0; attempt < 100; attempt++) {
          const [row] = await db.$queryRaw<
            Array<{ count: bigint }>
          >`SELECT count(*) AS count FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
          if (row.count > 0) {
            waiting = true;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        expect(waiting).toBe(true);
        release();
        await holder;
        expect(await processing).toBe(false);
      } finally {
        release();
        await holder?.catch(() => undefined);
        await processing?.catch(() => undefined);
        await db.workspace.deleteMany({ where: { id: workspaceId } });
        await db.$disconnect();
      }
    }, 20_000);
  },
);
