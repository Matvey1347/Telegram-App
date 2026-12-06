import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { TelegramSystemBotNotificationsService } from '../telegram-system-bot/telegram-system-bot-notifications.service';
import { TelegramAdSaleBotNotificationService } from './telegram-ad-sale-bot-notification.service';
import {
  claimNativePublicationNotification,
  enqueueNativePublicationNotification,
  findNextNativePublicationNotificationDueAt,
  readNextNativePublicationNotification,
  recoverProtectedConfirmationDue,
  releaseUnsentNativePublicationNotification,
  settleNativePublicationNotification,
  skipIneligibleNativePublicationNotification,
  type NativePublicationNotificationClaim,
} from './telegram-ad-sales-native-publication-notification.store';

const connectionString = process.env.AD_SALES_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;
const bookedAt = new Date('2026-06-01T12:00:00.000Z');
const publishedAt = new Date('2026-06-01T12:00:05.000Z');
const verifiedAt = new Date('2026-06-01T12:01:00.000Z');
const route = '-1001234567890';

integration('Native advertising publication notification in PostgreSQL', () => {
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

  async function createFixture(workspaceId: string, userId: string) {
    const member = await db.workspaceMember.create({
      data: { workspaceId, userId, role: 'owner' },
    });
    const channel = await db.telegramChannel.create({
      data: {
        workspaceId,
        title: 'QA channel',
        telegramChatId: '-1001234500001',
      },
    });
    const sale = await db.telegramAdSale.create({
      data: {
        workspaceId,
        title: 'QA native confirmation',
        advertiserName: 'QA buyer',
        settlementCurrency: 'PLN',
        status: 'IN_PROGRESS',
        createdByUserId: userId,
      },
    });
    const makePost = (nativeScheduleLineageRequired: boolean) =>
      db.telegramManagedPost.create({
        data: {
          workspaceId,
          assignedMemberId: member.id,
          telegramChannelId: channel.id,
          title: 'Independent fixture',
          text: 'Fixture body',
          status: 'PUBLISHED',
          scheduledAt: bookedAt,
          publishedAt,
          telegramRemoteStatus: 'PUBLISHED',
          telegramIdVerificationStatus: 'VERIFIED',
          telegramMessageIds: ['123'],
          telegramMessageUrls: ['https://t.me/c/1234500001/123'],
          nativeScheduleLineageRequired,
          ...(nativeScheduleLineageRequired
            ? {
                nativeTelegramChatId: '-1001234500001',
                nativeTelegramUserId: '12345',
                sourceId: 'synthetic-source',
                sourceType: 'MTPROTO' as const,
              }
            : {}),
          nativeSchedulePublicationVerifiedAt: nativeScheduleLineageRequired
            ? verifiedAt
            : null,
        },
      });
    const makePlacement = (
      managedPostId: string,
      status: 'PUBLISHED' | 'SCHEDULED' = 'PUBLISHED',
    ) =>
      db.telegramAdSalePlacement.create({
        data: {
          workspaceId,
          telegramAdSaleId: sale.id,
          telegramChannelId: channel.id,
          status,
          scheduledAt: bookedAt,
          scheduledManagedAt: bookedAt,
          timezone: 'UTC',
          pricingMode: 'MANUAL',
          expectedViews: 100,
          recommendedPrice: 100,
          minimumPrice: 80,
          agreedPrice: 100,
          currency: 'PLN',
          managedPostId,
          publishedAt: status === 'PUBLISHED' ? publishedAt : null,
        },
      });
    const post = await makePost(true);
    const placement = await makePlacement(post.id);
    const operation =
      await db.telegramAdSalePlacementDraftScheduleOperation.create({
        data: {
          workspaceId,
          actorUserId: userId,
          clientCommandId: randomUUID(),
          requestHash: 'a'.repeat(64),
          telegramAdSaleId: sale.id,
          telegramAdSalePlacementId: placement.id,
          telegramChannelId: channel.id,
          bookedAt,
          expectedUpdatedAt: bookedAt,
          timezone: 'UTC',
          isPermanentSnapshot: true,
          phase: 'SCHEDULED',
          managedPostId: post.id,
          attachedPlacementUpdatedAt: placement.updatedAt,
          attachedPostUpdatedAt: post.updatedAt,
          attachedPostContentHash: 'b'.repeat(64),
          resultPlacementUpdatedAt: placement.updatedAt,
          resultPostUpdatedAt: post.updatedAt,
          nativeDispatchStartedAt: bookedAt,
          nativeUpdatesCheckpoint: {
            pts: 12,
            qts: 0,
            date: 1780315200,
            seq: 3,
          },
        },
      });
    await db.telegramAdSalePlacementNativeScheduleAck.create({
      data: {
        operationId: operation.id,
        workspaceId,
        managedPostId: post.id,
        bookedAt,
        postUpdatedAt: post.updatedAt,
        sourceId: 'synthetic-source',
        telegramChatId: '-1001234500001',
        telegramUserId: '12345',
        scheduledMessageIds: ['47'],
        publishedMessageIds: ['123'],
        publishedAt,
        publicationVerifiedAt: verifiedAt,
      },
    });
    const scope = { saleId: sale.id, workspaceId };
    const key = {
      telegramAdSaleId_workspaceId_kind: {
        telegramAdSaleId: sale.id,
        workspaceId,
        kind: 'PUBLISHED' as const,
      },
    };
    const read = () =>
      db.telegramAdSaleNativePublicationNotification.findUniqueOrThrow({
        where: key,
      });
    const readSale = () =>
      db.telegramAdSale.findUniqueOrThrow({ where: { id: sale.id } });
    const enqueue = (client = db) =>
      enqueueNativePublicationNotification(client, workspaceId, sale.id);
    const claim = (version = sale.updatedAt, client = db) =>
      client.$transaction((tx) =>
        claimNativePublicationNotification(tx, scope, version),
      );
    const recordDispatch = (attemptId: string) =>
      db.telegramAdSaleNativePublicationNotification.updateMany({
        where: {
          telegramAdSaleId: sale.id,
          workspaceId,
          phase: 'STARTED',
          attemptId,
        },
        data: { dispatchChatId: route, dispatchPayloadHash: 'c'.repeat(64) },
      });
    const service = (sendSystemMessage: jest.Mock) => {
      const notifications = new TelegramSystemBotNotificationsService(
        db as PrismaService,
        { sendSystemMessage } as never,
      );
      return new TelegramAdSaleBotNotificationService(
        db as PrismaService,
        undefined as never,
        notifications,
      );
    };
    return {
      scope,
      key,
      sale,
      post,
      placement,
      operation,
      makePost,
      makePlacement,
      read,
      readSale,
      enqueue,
      claim,
      recordDispatch,
      service,
    };
  }

  async function withFixture(
    run: (fixture: Awaited<ReturnType<typeof createFixture>>) => Promise<void>,
  ) {
    const workspace = await db.workspace.create({
      data: {
        name: 'Native notification QA',
        primaryCurrency: 'PLN',
        timezone: 'UTC',
        publishedConfirmationDestination: 'TELEGRAM_GROUP',
        telegramNotificationChatId: route,
      },
    });
    const user = await db.user.create({
      data: {
        email: `${randomUUID()}@example.invalid`,
        passwordHash: 'fixture',
        name: 'Notification QA',
      },
    });
    try {
      await run(await createFixture(workspace.id, user.id));
    } finally {
      await db.workspace.delete({ where: { id: workspace.id } });
      await db.user.delete({ where: { id: user.id } });
    }
  }

  it('recovers each missing confirmation kind independently and uses distinct workspace routes and sent markers', async () => {
    await withFixture(async (f) => {
      const scheduledRoute = '987654321';
      await db.workspace.update({
        where: { id: f.scope.workspaceId },
        data: {
          scheduledConfirmationDestination: 'TELEGRAM_PRIVATE',
          telegramNotificationUserChatId: scheduledRoute,
        },
      });
      expect(await recoverProtectedConfirmationDue(db, 'SCHEDULED')).toBe(1);
      expect(await recoverProtectedConfirmationDue(db, 'PUBLISHED')).toBe(1);
      expect(await recoverProtectedConfirmationDue(db, 'SCHEDULED')).toBe(0);
      expect(await recoverProtectedConfirmationDue(db, 'PUBLISHED')).toBe(0);
      const scheduledKey = {
        telegramAdSaleId_workspaceId_kind: {
          ...f.key.telegramAdSaleId_workspaceId_kind,
          kind: 'SCHEDULED' as const,
        },
      };
      const scopedSchedule = { ...f.scope, kind: 'SCHEDULED' as const };
      const partial = await claimNativePublicationNotification(
        db,
        scopedSchedule,
        f.sale.updatedAt,
      );
      expect(partial).toMatchObject({ kind: 'SCHEDULED' });
      expect(
        await releaseUnsentNativePublicationNotification(db, {
          ...partial!,
          kind: 'PUBLISHED',
        }),
      ).toBe(false);
      expect(
        await releaseUnsentNativePublicationNotification(db, partial!),
      ).toBe(true);
      await db.telegramAdSaleNativePublicationNotification.update({
        where: scheduledKey,
        data: { dueAt: new Date(Date.now() - 1000) },
      });
      const sendSystemMessage = jest
        .fn()
        .mockResolvedValueOnce({ status: 'SENT', messageId: 111 })
        .mockResolvedValueOnce({ status: 'SENT', messageId: 222 });
      await f
        .service(sendSystemMessage)
        .deliverNativePublicationNotification(scopedSchedule, () => false);
      expect(sendSystemMessage).toHaveBeenCalledWith(
        expect.objectContaining({ chatId: scheduledRoute }),
      );
      expect(
        await db.telegramAdSaleNativePublicationNotification.findUnique({
          where: scheduledKey,
        }),
      ).toMatchObject({
        phase: 'SENT',
        remoteMessageId: '111',
        kind: 'SCHEDULED',
      });
      expect(await f.read()).toMatchObject({
        phase: 'PENDING',
        kind: 'PUBLISHED',
      });
      expect(await f.readSale()).toMatchObject({
        scheduledBotConfirmationSentAt: expect.any(Date) as Date,
        publishedBotConfirmationSentAt: null,
        updatedAt: f.sale.updatedAt,
      });
      await f
        .service(sendSystemMessage)
        .deliverNativePublicationNotification(f.scope, () => false);
      expect(sendSystemMessage).toHaveBeenCalledWith(
        expect.objectContaining({ chatId: route }),
      );
      expect(await f.read()).toMatchObject({
        phase: 'SENT',
        remoteMessageId: '222',
        kind: 'PUBLISHED',
      });
      expect(await f.readSale()).toMatchObject({
        scheduledBotConfirmationSentAt: expect.any(Date) as Date,
        publishedBotConfirmationSentAt: expect.any(Date) as Date,
        updatedAt: f.sale.updatedAt,
      });
      expect(sendSystemMessage).toHaveBeenCalledTimes(2);
    });
  });

  it('requires actual published placements and the exact native lineage, not a generic published label or forged marker', async () => {
    await withFixture(async (f) => {
      const updatePlacement = (status: 'PUBLISHED' | 'SCHEDULED') =>
        db.telegramAdSalePlacement.update({
          where: { id: f.placement.id },
          data: { status },
        });
      await updatePlacement('SCHEDULED');
      expect(await f.enqueue()).toBe(false);
      await updatePlacement('PUBLISHED');

      await db.telegramAdSalePlacementNativeScheduleAck.update({
        where: { operationId: f.operation.id },
        data: {
          publishedMessageIds: [],
          publishedAt: null,
          publicationVerifiedAt: null,
        },
      });
      expect(await f.enqueue()).toBe(false);
      await db.telegramAdSalePlacementNativeScheduleAck.update({
        where: { operationId: f.operation.id },
        data: {
          publishedMessageIds: ['123'],
          publishedAt,
          publicationVerifiedAt: verifiedAt,
        },
      });
      await db.telegramManagedPost.update({
        where: { id: f.post.id },
        data: {
          nativeSchedulePublicationVerifiedAt: new Date(
            verifiedAt.getTime() + 1,
          ),
        },
      });
      expect(await f.enqueue()).toBe(false);
      await db.telegramManagedPost.update({
        where: { id: f.post.id },
        data: { nativeSchedulePublicationVerifiedAt: verifiedAt },
      });

      // Even a genuine historical ACK cannot authorize a moved placement.
      await db.telegramAdSalePlacementDraftScheduleOperation.update({
        where: { id: f.operation.id },
        data: { telegramAdSalePlacementId: randomUUID() },
      });
      expect(await f.enqueue()).toBe(false);
      await db.telegramAdSalePlacementDraftScheduleOperation.update({
        where: { id: f.operation.id },
        data: { telegramAdSalePlacementId: f.placement.id },
      });

      const other = await f.makePost(false);
      const legacy = await f.makePlacement(other.id, 'SCHEDULED');
      expect(await f.enqueue()).toBe(false);
      await db.telegramAdSalePlacement.update({
        where: { id: legacy.id },
        data: { status: 'PUBLISHED' },
      });
      expect(
        await enqueueNativePublicationNotification(
          db,
          'other-workspace',
          f.sale.id,
        ),
      ).toBe(false);
      expect(await f.enqueue()).toBe(true);
      expect(await f.read()).toMatchObject({
        phase: 'PENDING',
        attemptId: null,
      });
    });
  });

  it('deduplicates enqueues and claims across workers and never reclaims STARTED after a crash', async () => {
    await withFixture(async (f) => {
      const results = await Promise.all([f.enqueue(db), f.enqueue(second)]);
      expect(results.sort()).toEqual([false, true]);
      expect(
        await findNextNativePublicationNotificationDueAt(db),
      ).toBeInstanceOf(Date);
      expect(await readNextNativePublicationNotification(db)).toMatchObject(
        f.scope,
      );
      const edited = await db.telegramAdSale.update({
        where: { id: f.sale.id },
        data: {
          title: 'New title',
          updatedAt: new Date(f.sale.updatedAt.getTime() + 1),
        },
      });
      expect(await f.claim(f.sale.updatedAt)).toBeNull();
      expect(
        await claimNativePublicationNotification(
          db,
          { ...f.scope, workspaceId: 'foreign' },
          edited.updatedAt,
        ),
      ).toBeNull();
      expect(
        await skipIneligibleNativePublicationNotification(db, f.scope),
      ).toBe(false);
      const claims = await Promise.all([
        f.claim(edited.updatedAt, db),
        f.claim(edited.updatedAt, second),
      ]);
      const claimed = claims.filter(
        (row): row is NativePublicationNotificationClaim => row !== null,
      );
      expect(claimed).toHaveLength(1);
      expect(await f.read()).toMatchObject({
        phase: 'STARTED',
        dueAt: null,
        attemptId: claimed[0].attemptId,
      });
      expect(
        await findNextNativePublicationNotificationDueAt(second),
      ).toBeNull();
      expect(await readNextNativePublicationNotification(second)).toBeNull();
      expect(await f.enqueue(second)).toBe(false);
      expect(await f.claim(edited.updatedAt, second)).toBeNull();
      // An uncertain adapter outcome is terminal too.
      expect(
        await settleNativePublicationNotification(db, claimed[0], 'UNCERTAIN'),
      ).toBe(true);
      expect(await f.read()).toMatchObject({
        phase: 'UNKNOWN',
        outcome: 'UNCERTAIN',
        dueAt: null,
      });
      expect(await f.enqueue(second)).toBe(false);
      expect(await f.claim(edited.updatedAt, second)).toBeNull();
      expect((await f.readSale()).publishedBotConfirmationSentAt).toBeNull();
    });
  });

  it('only releases a proven unsent claim and persists the exact successful remote evidence atomically', async () => {
    await withFixture(async (f) => {
      expect(await f.enqueue()).toBe(true);
      const first = (await f.claim())!;
      expect(await f.recordDispatch(first.attemptId)).toEqual({ count: 1 });
      expect(
        await releaseUnsentNativePublicationNotification(db, {
          ...first,
          attemptId: randomUUID(),
        }),
      ).toBe(false);
      expect(await releaseUnsentNativePublicationNotification(db, first)).toBe(
        true,
      );
      expect(await f.read()).toMatchObject({
        phase: 'PENDING',
        attemptId: null,
        dispatchChatId: null,
        dispatchPayloadHash: null,
      });
      const [clock] = await db.$queryRaw<{ delay: number }[]>`
        SELECT EXTRACT(EPOCH FROM ("dueAt" - (clock_timestamp() AT TIME ZONE 'UTC')))::double precision AS delay
        FROM "TelegramAdSaleNativePublicationNotification"
        WHERE "telegramAdSaleId"=${f.scope.saleId} AND "workspaceId"=${f.scope.workspaceId}
      `;
      expect(clock.delay).toBeGreaterThan(25);
      expect(clock.delay).toBeLessThanOrEqual(30);
      expect(await readNextNativePublicationNotification(db)).toBeNull();
      expect(await f.claim()).toBeNull();
      await db.telegramAdSaleNativePublicationNotification.update({
        where: f.key,
        data: { dueAt: new Date(0) },
      });
      const secondClaim = (await f.claim(f.sale.updatedAt, second))!;
      expect(secondClaim.attemptId).not.toBe(first.attemptId);
      expect(
        await settleNativePublicationNotification(db, first, 'UNCERTAIN'),
      ).toBe(false);
      await f.recordDispatch(secondClaim.attemptId);
      await expect(
        db.$transaction((tx) =>
          settleNativePublicationNotification(tx, secondClaim, 'SENT', '0'),
        ),
      ).rejects.toThrow('positive remote message ID');
      await expect(
        db.$transaction(async (tx) => {
          expect(
            await settleNativePublicationNotification(
              tx,
              secondClaim,
              'SENT',
              '987',
            ),
          ).toBe(true);
          throw new Error('Synthetic rollback');
        }),
      ).rejects.toThrow('Synthetic rollback');
      expect(await f.read()).toMatchObject({
        phase: 'STARTED',
        remoteMessageId: null,
      });
      expect((await f.readSale()).publishedBotConfirmationSentAt).toBeNull();
      expect(
        await db.$transaction((tx) =>
          settleNativePublicationNotification(tx, secondClaim, 'SENT', '987'),
        ),
      ).toBe(true);
      const sent = await f.read();
      expect(sent).toMatchObject({
        phase: 'SENT',
        outcome: 'SENT',
        remoteMessageId: '987',
        dispatchChatId: route,
        dueAt: null,
      });
      const sale = await f.readSale();
      expect(sale.publishedBotConfirmationSentAt).toEqual(sent.completedAt);
      expect(sale.updatedAt).toEqual(f.sale.updatedAt);
      expect(await f.enqueue()).toBe(false);
      expect(
        await releaseUnsentNativePublicationNotification(db, secondClaim),
      ).toBe(false);
    });
  });

  it('bounds proven-unsent preflight recovery to two claims without a third remote attempt', async () => {
    await withFixture(async (f) => {
      await f.enqueue();
      const first = await f.claim();
      expect(await releaseUnsentNativePublicationNotification(db, first!)).toBe(
        true,
      );
      await db.telegramAdSaleNativePublicationNotification.update({
        where: f.key,
        data: { dueAt: new Date(Date.now() - 1000) },
      });
      const secondClaim = await f.claim();
      expect(
        await releaseUnsentNativePublicationNotification(db, secondClaim!),
      ).toBe(true);
      expect(await f.read()).toMatchObject({
        phase: 'SKIPPED',
        outcome: 'PRECHECK_FAILED',
        attempts: 2,
        dueAt: null,
      });
      expect(await f.claim()).toBeNull();
      expect(await f.enqueue()).toBe(false);
    });
  });

  it('uses the current workspace route and records the exact positive remote message ID before returning', async () => {
    await withFixture(async (f) => {
      await f.enqueue();
      const sendSystemMessage = jest.fn(
        async (input: { chatId: string; text: string }) => {
          expect(input.chatId).toBe(route);
          expect(input.text.length).toBeGreaterThan(0);
          expect(await f.read()).toMatchObject({
            phase: 'STARTED',
            dispatchChatId: route,
            dispatchPayloadHash: expect.any(String) as string,
          });
          return { status: 'SENT' as const, messageId: 456 };
        },
      );
      await f
        .service(sendSystemMessage)
        .deliverNativePublicationNotification(f.scope, () => false);
      expect(sendSystemMessage).toHaveBeenCalledTimes(1);
      expect(await f.read()).toMatchObject({
        phase: 'SENT',
        remoteMessageId: '456',
        dispatchChatId: route,
      });
      expect(
        (await f.readSale()).publishedBotConfirmationSentAt,
      ).not.toBeNull();
      await f
        .service(sendSystemMessage)
        .deliverNativePublicationNotification(f.scope, () => false);
      expect(sendSystemMessage).toHaveBeenCalledTimes(1);
    });
  });

  it('skips an ineligible pending row without invoking the adapter and can enqueue after actual proof is restored', async () => {
    await withFixture(async (f) => {
      expect(await f.enqueue()).toBe(true);
      await db.telegramManagedPost.update({
        where: { id: f.post.id },
        data: { nativeSchedulePublicationVerifiedAt: null },
      });
      const sendSystemMessage = jest.fn();
      await f
        .service(sendSystemMessage)
        .deliverNativePublicationNotification(f.scope, () => false);
      expect(sendSystemMessage).not.toHaveBeenCalled();
      expect(await f.read()).toMatchObject({
        phase: 'SKIPPED',
        outcome: 'INELIGIBLE',
        attemptId: null,
      });
      await db.telegramManagedPost.update({
        where: { id: f.post.id },
        data: { nativeSchedulePublicationVerifiedAt: verifiedAt },
      });
      expect(await f.enqueue()).toBe(true);
      await db.workspace.update({
        where: { id: f.scope.workspaceId },
        data: { publishedConfirmationDestination: 'DISABLED' },
      });
      await f
        .service(sendSystemMessage)
        .deliverNativePublicationNotification(f.scope, () => false);
      expect(sendSystemMessage).not.toHaveBeenCalled();
      expect(await f.read()).toMatchObject({
        phase: 'SKIPPED',
        outcome: 'DISABLED',
        remoteMessageId: null,
      });
      expect(await f.enqueue()).toBe(false);
    });
  });

  it('rechecks actual placements after STARTED even when a concurrent placement insert did not change the sale revision', async () => {
    await withFixture(async (f) => {
      await f.enqueue();
      const remoteSend = jest.fn();
      const service = new TelegramAdSaleBotNotificationService(
        db as PrismaService,
        undefined as never,
        {
          sendToWorkspaceUser: async (input: {
            beforePublicationSend: (dispatch: {
              chatId: string;
              text: string;
            }) => Promise<void>;
            text: string;
          }) => {
            expect((await f.read()).phase).toBe('STARTED');
            await f.makePlacement((await f.makePost(false)).id, 'SCHEDULED');
            expect((await f.readSale()).updatedAt).toEqual(f.sale.updatedAt);
            await input.beforePublicationSend({
              chatId: route,
              text: input.text,
            });
            remoteSend();
            return { status: 'SENT', messageId: 456 };
          },
        } as never,
      );
      await service.deliverNativePublicationNotification(f.scope, () => false);
      expect(remoteSend).not.toHaveBeenCalled();
      expect(await f.read()).toMatchObject({
        phase: 'PENDING',
        attemptId: null,
        dispatchChatId: null,
      });
      await db.telegramAdSaleNativePublicationNotification.update({
        where: f.key,
        data: { dueAt: new Date(Date.now() - 1000) },
      });
      await service.deliverNativePublicationNotification(f.scope, () => false);
      expect(await f.read()).toMatchObject({
        phase: 'SKIPPED',
        outcome: 'INELIGIBLE',
      });
    });
  });

  it('locally retries a known positive response after transient sale-lock contention without another remote send', async () => {
    await withFixture(async (f) => {
      await f.enqueue();
      let blocker: Promise<unknown> | undefined;
      const sendSystemMessage = jest.fn(async () => {
        let locked!: () => void;
        const ready = new Promise<void>((resolve) => {
          locked = resolve;
        });
        blocker = second.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM "TelegramAdSale" WHERE id=${f.scope.saleId} FOR UPDATE`;
          locked();
          await new Promise((resolve) => setTimeout(resolve, 90));
        });
        await ready;
        return { status: 'SENT' as const, messageId: 456 };
      });
      await f
        .service(sendSystemMessage)
        .deliverNativePublicationNotification(f.scope, () => false);
      await blocker;
      expect(sendSystemMessage).toHaveBeenCalledTimes(1);
      expect(await f.read()).toMatchObject({
        phase: 'SENT',
        remoteMessageId: '456',
      });
    });
  });

  it('does not send again after a remote exception with committed dispatch evidence', async () => {
    await withFixture(async (f) => {
      await f.enqueue();
      const sendSystemMessage = jest.fn(async () => {
        expect(await f.read()).toMatchObject({
          phase: 'STARTED',
          dispatchChatId: route,
        });
        throw new Error('Synthetic uncertain Telegram outcome');
      });
      await f
        .service(sendSystemMessage)
        .deliverNativePublicationNotification(f.scope, () => false);
      expect(sendSystemMessage).toHaveBeenCalledTimes(1);
      expect(await f.read()).toMatchObject({
        phase: 'UNKNOWN',
        outcome: 'UNCERTAIN',
        dispatchChatId: route,
        remoteMessageId: null,
        dueAt: null,
      });
      expect(await f.enqueue()).toBe(false);
      expect(await readNextNativePublicationNotification(second)).toBeNull();
      await f
        .service(sendSystemMessage)
        .deliverNativePublicationNotification(f.scope, () => false);
      expect(sendSystemMessage).toHaveBeenCalledTimes(1);
      expect((await f.readSale()).publishedBotConfirmationSentAt).toBeNull();
    });
  });
});
