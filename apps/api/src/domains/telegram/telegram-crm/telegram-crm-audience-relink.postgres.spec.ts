import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { setupAudienceFixture } from '../../../../test/crm-audience-fixture';
import { TelegramCrmAudienceReconcileService } from './telegram-crm-audience-reconcile.service';
import { TelegramCrmAudienceAssignmentService } from './telegram-crm-audience-assignment.service';
import { TelegramCrmAudienceOfferService } from './telegram-crm-audience-offer.service';
import { TelegramChannelAdPricingReadService } from '../telegram-channels/telegram-channel-ad-pricing-read.service';

const database = process.env.CRM_TAG_TEST_DATABASE_URL;
if (database) {
  const target = new URL(database);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
    !/(_qa_|_test$)/.test(target.pathname)
  )
    throw new Error(
      'CRM audience tests require an isolated local test database',
    );
}

(database ? describe : describe.skip)(
  'audience suppression on relinking',
  () => {
    it('moves a removal to the first contact only', async () => {
      const db = testPrismaClient({
        adapter: new PrismaPg({ connectionString: database! }),
      });
      const workspaceId = `zz-304-${randomUUID()}`;
      try {
        const { contact, conversation, external } = await setupAudienceFixture(
          db,
          workspaceId,
          'unused',
          'automatic',
        );
        const other = await db.telegramAdvertiser.create({
          data: { workspaceId, displayName: 'other' },
        });
        await db.telegramAdvertiserTagAssignment.create({
          data: {
            workspaceId,
            advertiserId: other.id,
            tagId: external.id,
            audienceSource: 'LEAD_SEARCH',
          },
        });
        await db.telegramCrmConversation.update({
          where: { id: conversation.id },
          data: { audienceSuppressed: true, audienceReconcilePending: true },
        });
        const service = new TelegramCrmAudienceReconcileService(db as never);
        await service.process(workspaceId, conversation.id);
        expect(
          (
            await db.telegramAdvertiser.findUniqueOrThrow({
              where: { id: contact.id },
            })
          ).audienceSuppressed,
        ).toBe(true);
        await db.telegramCrmConversation.update({
          where: { id: conversation.id },
          data: { contactId: other.id, audienceReconcilePending: true },
        });
        await service.process(workspaceId, conversation.id);
        expect(
          (
            await db.telegramAdvertiser.findUniqueOrThrow({
              where: { id: other.id },
            })
          ).audienceSuppressed,
        ).toBe(false);
        expect(
          await db.telegramAdvertiserTagAssignment.count({
            where: { workspaceId, advertiserId: other.id, tagId: external.id },
          }),
        ).toBe(1);
      } finally {
        await db.workspace.deleteMany({ where: { id: workspaceId } });
        await db.$disconnect();
      }
    });

    it('retains the last known price classification if an edit removes the offer', async () => {
      const db = testPrismaClient({
        adapter: new PrismaPg({ connectionString: database! }),
      });
      const workspaceId = `zz-304-${randomUUID()}`;
      try {
        const { contact, internal, input } = await setupAudienceFixture(
          db,
          workspaceId,
          'unused',
          'automatic',
        );
        const message = await db.telegramCrmMessage.create({ data: input });
        const offers = new TelegramCrmAudienceOfferService(
          db as never,
          new TelegramChannelAdPricingReadService(db as never),
        );
        const service = new TelegramCrmAudienceAssignmentService(
          db as never,
          offers,
        );
        expect(await service.process(workspaceId, message.id)).toBe(true);
        await db.telegramCrmMessage.update({
          where: { id: message.id },
          data: {
            text: 'Обновление без прайса',
            editedAt: new Date('2025-01-02'),
          },
        });
        expect(await service.process(workspaceId, message.id)).toBe(false);
        expect(
          await db.telegramAdvertiserTagAssignment.findMany({
            where: { workspaceId, advertiserId: contact.id },
            select: { tagId: true, audienceSource: true },
          }),
        ).toEqual([{ tagId: internal.id, audienceSource: 'PRICE_OFFER' }]);
      } finally {
        await db.workspace.deleteMany({ where: { id: workspaceId } });
        await db.$disconnect();
      }
    });
  },
);
