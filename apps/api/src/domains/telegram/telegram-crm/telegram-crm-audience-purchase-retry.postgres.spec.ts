import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import {
  TelegramCrmSystemTagsService,
  lockCrmTagSettings,
} from './telegram-crm-system-tags.service';
import { TelegramCrmAudienceRepairJobService } from './telegram-crm-audience-repair-job.service';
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
          await db.telegramCrmAudiencePurchaseRetry.count({
            where: { workspaceId },
          }),
        ).toBe(1);
        release();
        await holder;
        const purchases = new TelegramCrmSystemTagsService(db as never);
        const worker = new TelegramCrmAudienceRepairJobService(
          db as never,
          {} as never,
          purchases,
        );
        await worker.drain(workspaceId);
        expect(
          await db.telegramAdvertiserTagAssignment.count({
            where: { workspaceId, advertiserId: contact.id, tagId: tag.id },
          }),
        ).toBe(1);
        expect(
          await db.telegramCrmAudiencePurchaseRetry.count({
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
        await db.workspace.deleteMany({ where: { id: workspaceId } });
        await db.$disconnect();
      }
    }, 30_000);
  },
);
