import { randomUUID } from 'node:crypto';
import {
  PrismaClient,
  type Prisma,
  type TelegramAdSalePlacement,
} from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import type { PrismaService } from '../../../prisma/prisma.service';
import { reconcileAdSalePlacementProjection } from './telegram-ad-sales-reconcile-placement';

const connectionString = process.env.AD_SALES_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Ad Sales reconciliation projection in PostgreSQL', () => {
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

  async function withFixture(
    run: (fixture: Awaited<ReturnType<typeof createFixture>>) => Promise<void>,
  ) {
    const workspace = await db.workspace.create({
      data: { name: 'Reconcile QA', primaryCurrency: 'PLN' },
    });
    const user = await db.user.create({
      data: {
        email: `reconcile-${randomUUID()}@example.invalid`,
        name: 'Reconcile QA',
        passwordHash: 'fixture',
      },
    });
    try {
      await run(await createFixture(workspace.id, user.id));
    } finally {
      await db.workspace.delete({ where: { id: workspace.id } });
      await db.user.delete({ where: { id: user.id } });
    }
  }

  async function createFixture(workspaceId: string, userId: string) {
    const member = await db.workspaceMember.create({
      data: { workspaceId, userId, role: 'owner' },
    });
    const channel = await db.telegramChannel.create({
      data: { workspaceId, title: 'Reconcile QA' },
    });
    const sale = await db.telegramAdSale.create({
      data: {
        workspaceId,
        advertiserName: 'Reconcile QA',
        settlementCurrency: 'PLN',
        status: 'RESERVED',
      },
    });
    const post = await db.telegramManagedPost.create({
      data: {
        workspaceId,
        telegramChannelId: channel.id,
        assignedMemberId: member.id,
        title: 'Reconcile QA',
        status: 'PUBLISHED',
        telegramRemoteStatus: 'PUBLISHED',
        telegramIdVerificationStatus: 'VERIFIED',
        telegramMessageIds: ['47'],
      },
    });
    const placement = await db.telegramAdSalePlacement.create({
      data: {
        workspaceId,
        telegramAdSaleId: sale.id,
        telegramChannelId: channel.id,
        status: 'RESERVED',
        scheduledAt: new Date('2026-07-01T10:00:00Z'),
        timezone: 'UTC',
        pricingMode: 'MANUAL',
        expectedViews: 100,
        recommendedPrice: 100,
        minimumPrice: 80,
        agreedPrice: 100,
        currency: 'PLN',
        managedPostId: post.id,
        deleteAfterHoursSnapshot: 24,
      },
    });
    const actualDate = new Date('2026-07-01T15:00:00Z');
    const createRaw = (telegramMessageId = '47') =>
      db.telegramPost.create({
        data: {
          workspaceId,
          telegramChannelId: channel.id,
          telegramMessageId,
          postDate: actualDate,
          viewsCount: 500,
          reactionsCount: 12,
        },
      });
    const read = () =>
      db.telegramAdSalePlacement.findUniqueOrThrow({
        where: { id: placement.id },
      });
    const reconcile = (snapshot: TelegramAdSalePlacement, client = db) =>
      reconcileAdSalePlacementProjection(client as PrismaService, snapshot);
    return { placement, post, read, reconcile, createRaw, actualDate };
  }

  it('requires real publication evidence then projects actual date and exact link once', async () => {
    await withFixture(async (f) => {
      expect(await f.reconcile(f.placement)).toBe(false);
      expect(await f.read()).toEqual(f.placement);
      const raw = await f.createRaw();
      expect(await f.reconcile(f.placement)).toBe(true);
      const applied = await f.read();
      expect(applied).toMatchObject({
        status: 'PUBLISHED',
        telegramPostId: raw.id,
        publishedAt: f.actualDate,
        plannedDeleteAt: new Date('2026-07-02T15:00:00Z'),
        actualViewsFinal: 500,
        actualReactionsFinal: 12,
      });
      expect(applied.updatedAt.getTime()).toBeGreaterThan(
        f.placement.updatedAt.getTime(),
      );
      expect(await f.reconcile(applied)).toBe(false);
      expect(await f.read()).toEqual(applied);
    });
  });

  it('skips stale same-millisecond attachment, status or booking changes', async () => {
    await withFixture(async (f) => {
      const raw = await f.createRaw();
      const newLink = await f.createRaw('48');
      await second.telegramAdSalePlacement.update({
        where: { id: f.placement.id },
        data: { telegramPostId: newLink.id, updatedAt: f.placement.updatedAt },
      });
      const rebound = await f.read();
      expect(await f.reconcile(f.placement)).toBe(false);
      expect(await f.read()).toEqual(rebound);
      // Same-place/same-version identity is inconsistent: do not replace or detach.
      expect(await f.reconcile(rebound)).toBe(false);
      expect(await f.read()).toEqual(rebound);
      await second.telegramAdSalePlacement.update({
        where: { id: f.placement.id },
        data: {
          telegramPostId: raw.id,
          status: 'CANCELLED',
          updatedAt: f.placement.updatedAt,
        },
      });
      const cancelled = await f.read();
      expect(await f.reconcile(f.placement)).toBe(false);
      expect(await f.read()).toEqual(cancelled);
      expect(await f.reconcile(cancelled)).toBe(false);
      expect(await f.read()).toMatchObject({
        status: 'CANCELLED',
        telegramPostId: raw.id,
        publishedAt: null,
      });
    });
  });

  it('preserves known published and raw-only identity, even if managed verification is lost', async () => {
    await withFixture(async (f) => {
      const raw = await f.createRaw();
      expect(await f.reconcile(f.placement)).toBe(true);
      const applied = await f.read();
      expect(applied.telegramPostId).toBe(raw.id);
      await second.telegramManagedPost.update({
        where: { id: f.post.id },
        data: {
          telegramIdVerificationStatus: 'MISSING',
          telegramRemoteStatus: 'MISSING',
        },
      });
      expect(await f.reconcile(applied)).toBe(false);
      expect(await f.read()).toEqual(applied);
      const rawOnly = await second.telegramAdSalePlacement.update({
        where: { id: applied.id },
        data: {
          managedPostId: null,
          status: 'COMPLETED',
          completedAt: new Date('2026-07-02T15:00:00Z'),
        },
      });
      expect(await f.reconcile(rawOnly)).toBe(false);
      expect(await f.read()).toEqual(rawOnly);
    });
  });

  it('revalidates verified identity after metrics reading and before projection', async () => {
    await withFixture(async (f) => {
      await f.createRaw();
      const client = {
        telegramManagedPost: db.telegramManagedPost,
        telegramPost: db.telegramPost,
        telegramPostMetricSnapshot: db.telegramPostMetricSnapshot,
        async $transaction<T>(
          action: (tx: Prisma.TransactionClient) => Promise<T>,
        ) {
          await second.telegramManagedPost.update({
            where: { id: f.post.id },
            data: {
              telegramMessageIds: ['99'],
              updatedAt: f.post.updatedAt,
            },
          });
          return db.$transaction(action);
        },
      };
      expect(
        await reconcileAdSalePlacementProjection(
          client as unknown as PrismaService,
          f.placement,
        ),
      ).toBe(false);
      expect(await f.read()).toEqual(f.placement);
    });
  });

  it('does not project unresolved journal evidence or revive a terminal sale', async () => {
    await withFixture(async (f) => {
      await f.createRaw();
      const journal = await db.telegramManagedPostSendOperation.create({
        data: {
          postId: f.post.id,
          workspaceId: f.post.workspaceId,
          channelId: f.post.telegramChannelId,
          sourceType: 'BOT',
          sourceId: 'synthetic',
          ordinal: 0,
          payloadHash: 'synthetic',
          status: 'UNKNOWN',
        },
      });
      expect(await f.reconcile(f.placement)).toBe(false);
      expect(await f.read()).toEqual(f.placement);
      await db.telegramManagedPostSendOperation.delete({
        where: { id: journal.id },
      });
      await second.telegramAdSale.update({
        where: { id: f.placement.telegramAdSaleId },
        data: { status: 'CANCELLED' },
      });
      expect(await f.reconcile(f.placement)).toBe(false);
      expect(await f.read()).toEqual(f.placement);
    });
  });

  it('rejects malformed, overflowing and duplicate Telegram observation IDs', async () => {
    await withFixture(async (f) => {
      for (const ids of [['bad'], ['2147483648'], ['47', '47']]) {
        await second.telegramManagedPost.update({
          where: { id: f.post.id },
          data: { telegramMessageIds: ids, publishedAt: f.actualDate },
        });
        expect(await f.reconcile(f.placement)).toBe(false);
        expect(await f.read()).toEqual(f.placement);
      }
      const invalid = await f.createRaw('invalid-raw');
      const rawOnly = await second.telegramAdSalePlacement.update({
        where: { id: f.placement.id },
        data: {
          managedPostId: null,
          telegramPostId: invalid.id,
          status: 'PUBLISHED',
          publishedAt: f.actualDate,
        },
      });
      expect(await f.reconcile(rawOnly)).toBe(false);
      expect(await f.read()).toEqual(rawOnly);
    });
  });

  it('does not duplicate a legacy owned managed alias, even without raw Telegram history', async () => {
    await withFixture(async (f) => {
      await second.telegramManagedPost.update({
        where: { id: f.post.id },
        data: { publishedAt: f.actualDate },
      });
      const { workspaceId, telegramChannelId, assignedMemberId } = f.post;
      const alias = (ids: string[]) =>
        db.telegramManagedPost.create({
          data: {
            workspaceId,
            telegramChannelId,
            assignedMemberId,
            title: 'Legacy alias',
            status: 'PUBLISHED',
            telegramRemoteStatus: 'PUBLISHED',
            telegramIdVerificationStatus: 'VERIFIED',
            telegramMessageIds: ids,
            publishedAt: f.actualDate,
          },
        });
      const owned = await alias(['47']);
      const other = await db.telegramAdSalePlacement.create({
        data: {
          workspaceId,
          telegramChannelId,
          telegramAdSaleId: f.placement.telegramAdSaleId,
          status: 'PUBLISHED',
          scheduledAt: f.placement.scheduledAt,
          timezone: 'UTC',
          pricingMode: 'MANUAL',
          expectedViews: 100,
          recommendedPrice: 100,
          minimumPrice: 80,
          agreedPrice: 100,
          currency: 'PLN',
          managedPostId: owned.id,
          publishedAt: f.actualDate,
        },
      });
      expect(await f.reconcile(f.placement)).toBe(false);
      expect(await f.read()).toEqual(f.placement);
      // Only a transitive album sibling now connects the two placements.
      await second.telegramManagedPost.update({
        where: { id: owned.id },
        data: { telegramMessageIds: ['48'] },
      });
      const bridge = await alias(['47', '48']);
      expect(await f.reconcile(f.placement)).toBe(false);
      expect(await f.read()).toEqual(f.placement);
      await db.telegramManagedPost.delete({ where: { id: bridge.id } });
      // A conflicting retained ACK is also an alias, even if current IDs
      // have been rewritten and raw history is absent.
      await db.telegramManagedPostSendOperation.create({
        data: {
          postId: owned.id,
          workspaceId,
          channelId: telegramChannelId,
          sourceType: 'BOT',
          sourceId: 'synthetic',
          ordinal: 0,
          payloadHash: 'synthetic',
          status: 'ACKED',
          messageIds: ['47'],
        },
      });
      expect(await f.reconcile(f.placement)).toBe(false);
      expect(await f.read()).toEqual(f.placement);
      expect(
        (
          await db.telegramAdSalePlacement.findUniqueOrThrow({
            where: { id: other.id },
          })
        ).managedPostId,
      ).toBe(owned.id);
    });
  });

  it('requires exact ACK identity and no retained cancellation/native replacement evidence', async () => {
    await withFixture(async (f) => {
      const raw = await f.createRaw();
      const journal = await db.telegramManagedPostSendOperation.create({
        data: {
          postId: f.post.id,
          workspaceId: f.post.workspaceId,
          channelId: f.post.telegramChannelId,
          sourceType: 'BOT',
          sourceId: 'synthetic',
          ordinal: 0,
          payloadHash: 'synthetic',
          status: 'ACKED',
          messageIds: ['99'],
        },
      });
      expect(await f.reconcile(f.placement)).toBe(false);
      expect(await f.read()).toEqual(f.placement);
      await db.telegramManagedPostSendOperation.update({
        where: { id: journal.id },
        data: { messageIds: ['47'] },
      });
      await db.telegramManagedPostNativeRecovery.create({
        data: {
          postId: f.post.id,
          workspaceId: f.post.workspaceId,
          channelId: f.post.telegramChannelId,
          sourceId: 'synthetic',
          owner: 'synthetic',
          scheduledAt: f.placement.scheduledAt,
          oldMessageIds: ['21'],
          newMessageIds: ['47'],
          status: 'ACKED',
        },
      });
      expect(await f.reconcile(f.placement)).toBe(false);
      expect(await f.read()).toEqual(f.placement);
      await db.telegramManagedPostNativeRecovery.delete({
        where: { postId: f.post.id },
      });
      await db.telegramManagedPostNativeCancellationEvidence.create({
        data: {
          postId: f.post.id,
          workspaceId: f.post.workspaceId,
          channelId: f.post.telegramChannelId,
          claimOwner: 'synthetic',
          nativeTelegramChatId: '-1001234567890',
          nativeTelegramUserId: '123',
          nativeSourceId: 'synthetic',
          bookedAt: f.placement.scheduledAt,
          publishedMessageIds: ['47'],
          payloadHash: 'synthetic',
        },
      });
      expect(await f.reconcile(f.placement)).toBe(false);
      expect(await f.read()).toEqual(f.placement);
      await db.telegramManagedPostNativeCancellationEvidence.delete({
        where: { postId: f.post.id },
      });
      expect(await f.reconcile(f.placement)).toBe(true);
      expect(await f.read()).toMatchObject({
        status: 'PUBLISHED',
        telegramPostId: raw.id,
        publishedAt: f.actualDate,
      });
    });
  });

  it('does not wait on a live publication lock and retries only from a fresh snapshot', async () => {
    await withFixture(async (f) => {
      await f.createRaw();
      await second.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM "TelegramManagedPost" WHERE id=${f.post.id} FOR UPDATE`;
          expect(await f.reconcile(f.placement)).toBe(false);
          expect(await f.read()).toEqual(f.placement);
        },
        { timeout: 5000 },
      );
      expect(await f.reconcile(await f.read())).toBe(true);
    });
  });
});
