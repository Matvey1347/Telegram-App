import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { lockCrmTagSettings } from './telegram-crm-system-tags.service';
import { TelegramCrmAudiencePurchaseEventService } from './telegram-crm-audience-purchase-event.service';
import { recalculateAdvertiserStats } from '../telegram-ad-sales/telegram-ad-sales-advertiser-identity';

const database =
  process.env.CRM_TAG_TEST_DATABASE_URL ??
  process.env.PUBLICATION_TEST_DATABASE_URL;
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
  'purchase tag retry on PostgreSQL',
  () => {
    it('recovers a committed purchase event when a new worker starts', async () => {
      const db = testPrismaClient({
        adapter: new PrismaPg({ connectionString: database! }),
      });
      const workspaceId = `zz-restart-${randomUUID()}`;
      let worker: TelegramCrmAudiencePurchaseEventService | undefined;
      try {
        await db.workspace.create({
          data: { id: workspaceId, name: 'ZZ restart test' },
        });
        const contact = await db.telegramAdvertiser.create({
          data: { workspaceId, displayName: 'ZZ client' },
        });
        const tag = await db.telegramAdvertiserTag.create({
          data: { workspaceId, name: 'внут', audienceKey: 'внут' },
        });
        await db.telegramAdCrmWorkspaceSettings.create({
          data: { workspaceId, purchaseTagId: tag.id },
        });
        await db.$transaction((tx) =>
          recalculateAdvertiserStats(
            { prisma: db } as never,
            workspaceId,
            contact.id,
            tx,
          ),
        );
        expect(
          await db.telegramCrmAudiencePurchaseEvent.count({
            where: { workspaceId },
          }),
        ).toBe(1);
        worker = new TelegramCrmAudiencePurchaseEventService(db as never);
        const completed = new Promise<void>((resolve, reject) => {
          const drain = worker!.drain.bind(worker);
          jest.spyOn(worker!, 'drain').mockImplementation(async () => {
            try {
              await drain();
              resolve();
            } catch (error) {
              reject(error);
            }
          });
        });
        worker.onApplicationBootstrap();
        await completed;
        expect(
          await db.telegramAdvertiserTagAssignment.count({
            where: { workspaceId, advertiserId: contact.id, tagId: tag.id },
          }),
        ).toBe(1);
        expect(
          await db.telegramCrmAudiencePurchaseEvent.count({
            where: { workspaceId },
          }),
        ).toBe(0);
      } finally {
        worker?.onModuleDestroy();
        await db.telegramCrmAudiencePurchaseEvent.deleteMany({
          where: { workspaceId },
        });
        await db.workspace.deleteMany({ where: { id: workspaceId } });
        await db.$disconnect();
      }
    }, 30_000);

    it('does not deliver an audience event when the payment transaction rolls back', async () => {
      const db = testPrismaClient({
        adapter: new PrismaPg({ connectionString: database! }),
      });
      const workspaceId = `zz-rollback-${randomUUID()}`;
      try {
        await db.workspace.create({
          data: { id: workspaceId, name: 'ZZ rollback test' },
        });
        const contact = await db.telegramAdvertiser.create({
          data: { workspaceId, displayName: 'ZZ client' },
        });
        const tag = await db.telegramAdvertiserTag.create({
          data: { workspaceId, name: 'внут', audienceKey: 'внут' },
        });
        await db.telegramAdCrmWorkspaceSettings.create({
          data: { workspaceId, purchaseTagId: tag.id },
        });
        await expect(
          db.$transaction(
            async (tx) => {
              await recalculateAdvertiserStats(
                { prisma: db } as never,
                workspaceId,
                contact.id,
                tx,
              );
              throw new Error('payment rolled back');
            },
            { isolationLevel: 'Serializable' },
          ),
        ).rejects.toThrow('payment rolled back');
        await new TelegramCrmAudiencePurchaseEventService(db as never).drain();
        expect(
          await db.telegramAdvertiserTagAssignment.count({
            where: { workspaceId },
          }),
        ).toBe(0);
        expect(
          await db.telegramCrmAudiencePurchaseEvent.count({
            where: { workspaceId },
          }),
        ).toBe(0);
      } finally {
        await db.telegramCrmAudiencePurchaseEvent.deleteMany({
          where: { workspaceId },
        });
        await db.workspace.deleteMany({ where: { id: workspaceId } });
        await db.$disconnect();
      }
    });

    it('preserves a manual audience selection made after the payment snapshot', async () => {
      const db = testPrismaClient({
        adapter: new PrismaPg({ connectionString: database! }),
      });
      const workspaceId = `zz-snapshot-${randomUUID()}`;
      let release!: () => void;
      let started!: () => void;
      const snapshotReady = new Promise<void>((resolve) => {
        started = resolve;
      });
      const manualDone = new Promise<void>((resolve) => {
        release = resolve;
      });
      let payment: Promise<unknown> | undefined;
      try {
        await db.workspace.create({
          data: { id: workspaceId, name: 'ZZ snapshot test' },
        });
        const contact = await db.telegramAdvertiser.create({
          data: { workspaceId, displayName: 'ZZ client' },
        });
        const internal = await db.telegramAdvertiserTag.create({
          data: { workspaceId, name: 'внут', audienceKey: 'внут' },
        });
        const external = await db.telegramAdvertiserTag.create({
          data: { workspaceId, name: 'внеш', audienceKey: 'внеш' },
        });
        await db.telegramAdCrmWorkspaceSettings.create({
          data: { workspaceId, purchaseTagId: internal.id },
        });
        payment = db.$transaction(
          async (tx) => {
            await tx.telegramAdvertiser.findFirst({
              where: { workspaceId, id: contact.id },
            });
            started();
            await manualDone;
            await recalculateAdvertiserStats(
              { prisma: db } as never,
              workspaceId,
              contact.id,
              tx,
            );
          },
          { isolationLevel: 'Serializable', timeout: 20_000 },
        );
        await snapshotReady;
        await db.$transaction(async (tx) => {
          await lockCrmTagSettings(tx, workspaceId);
          await tx.telegramAdvertiserTagAssignment.create({
            data: { workspaceId, advertiserId: contact.id, tagId: external.id },
          });
        });
        release();
        await payment;
        const worker = new TelegramCrmAudiencePurchaseEventService(db as never);
        await worker.drain();
        worker.onModuleDestroy();
        const assignments = await db.telegramAdvertiserTagAssignment.findMany({
          where: { workspaceId, advertiserId: contact.id },
          select: { tagId: true },
        });
        expect(assignments.map(({ tagId }) => tagId)).toEqual([external.id]);
      } finally {
        release?.();
        if (payment) await payment.catch(() => undefined);
        await db.telegramCrmAudiencePurchaseEvent.deleteMany({
          where: { workspaceId },
        });
        await db.workspace.deleteMany({ where: { id: workspaceId } });
        await db.$disconnect();
      }
    }, 30_000);

    it('does not wait for a tag lock and eventually assigns the purchase tag', async () => {
      const db = testPrismaClient({
        adapter: new PrismaPg({ connectionString: database! }),
      });
      const workspaceId = `zz-retry-${randomUUID()}`;
      let release!: () => void;
      let acquired!: () => void;
      const acquiredLock = new Promise<void>((resolve) => {
        acquired = resolve;
      });
      const releaseLock = new Promise<void>((resolve) => {
        release = resolve;
      });
      let holder: Promise<unknown> | undefined;
      try {
        await db.workspace.create({
          data: { id: workspaceId, name: 'ZZ retry test' },
        });
        const contact = await db.telegramAdvertiser.create({
          data: { workspaceId, displayName: 'ZZ client' },
        });
        const tag = await db.telegramAdvertiserTag.create({
          data: { workspaceId, name: 'внут', audienceKey: 'внут' },
        });
        await db.telegramAdCrmWorkspaceSettings.create({
          data: { workspaceId, purchaseTagId: tag.id },
        });
        holder = db.$transaction(
          async (tx) => {
            await lockCrmTagSettings(tx, workspaceId);
            acquired();
            await releaseLock;
          },
          { timeout: 20_000 },
        );
        await acquiredLock;
        await recalculateAdvertiserStats(
          { prisma: db } as never,
          workspaceId,
          contact.id,
          db,
        );
        expect(
          await db.telegramCrmAudiencePurchaseEvent.count({
            where: { workspaceId },
          }),
        ).toBe(1);
        release();
        await holder;
        const worker = new TelegramCrmAudiencePurchaseEventService(db as never);
        await worker.drain();
        worker.onModuleDestroy();
        expect(
          await db.telegramAdvertiserTagAssignment.count({
            where: { workspaceId, advertiserId: contact.id, tagId: tag.id },
          }),
        ).toBe(1);
        expect(
          await db.telegramCrmAudiencePurchaseEvent.count({
            where: { workspaceId },
          }),
        ).toBe(0);
        expect(
          await db.telegramCrmAudienceRepairJob.count({
            where: { workspaceId },
          }),
        ).toBe(0);
      } finally {
        release?.();
        if (holder) await holder.catch(() => undefined);
        await db.telegramCrmAudiencePurchaseEvent.deleteMany({
          where: { workspaceId },
        });
        await db.workspace.deleteMany({ where: { id: workspaceId } });
        await db.$disconnect();
      }
    }, 30_000);
  },
);
