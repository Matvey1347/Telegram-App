import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { TelegramCrmAudienceRepairService } from './telegram-crm-audience-repair.service';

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
  'audience conflict repair on PostgreSQL',
  () => {
    it('keeps the later audience when no price is available, leaves other tags and is idempotent', async () => {
      const db = testPrismaClient({
        adapter: new PrismaPg({ connectionString: database! }),
      });
      const workspaceId = `zz-repair-${randomUUID()}`;
      try {
        await db.workspace.create({
          data: { id: workspaceId, name: 'ZZ repair test' },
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
        const other = await db.telegramAdvertiserTag.create({
          data: { workspaceId, name: 'ZZ other' },
        });
        await db.telegramAdvertiserTagAssignment.createMany({
          data: [
            {
              workspaceId,
              advertiserId: contact.id,
              tagId: internal.id,
              createdAt: new Date('2025-01-01'),
            },
            {
              workspaceId,
              advertiserId: contact.id,
              tagId: external.id,
              createdAt: new Date('2025-01-02'),
            },
            { workspaceId, advertiserId: contact.id, tagId: other.id },
          ],
        });
        const service = new TelegramCrmAudienceRepairService(
          db as never,
          { classify: jest.fn() } as never,
        );
        expect(
          await service.repair(workspaceId, { contactId: contact.id }),
        ).toBe(true);
        expect(
          await service.repair(workspaceId, { contactId: contact.id }),
        ).toBe(false);
        expect(
          (
            await db.telegramAdvertiserTagAssignment.findMany({
              where: { workspaceId, advertiserId: contact.id },
              select: { tagId: true },
            })
          )
            .map(({ tagId }) => tagId)
            .sort(),
        ).toEqual([external.id, other.id].sort());
        await db.telegramAdvertiserTagAssignment.create({
          data: {
            workspaceId,
            advertiserId: contact.id,
            tagId: internal.id,
            createdAt: new Date('2025-01-01'),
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
            crmSyncEnabled: false,
            crmSendEnabled: false,
            mtprotoPublishingEnabled: false,
          },
        });
        const peer = await db.telegramCrmPeer.create({
          data: { workspaceId, contactId: contact.id, telegramUserId: '123' },
        });
        const conversation = await db.telegramCrmConversation.create({
          data: {
            workspaceId,
            contactId: contact.id,
            telegramCrmPeerId: peer.id,
            mtprotoAccountId: account.id,
            telegramDialogId: '123',
          },
        });
        await db.telegramCrmMessage.create({
          data: {
            workspaceId,
            conversationId: conversation.id,
            mtprotoAccountId: account.id,
            telegramMessageId: '1',
            direction: 'OUTBOUND',
            origin: 'TELEGRAM_SYNC',
            sentAt: new Date('2025-01-01'),
            text: 'Реклама 985 грн',
          },
        });
        const priced = new TelegramCrmAudienceRepairService(
          db as never,
          { classify: jest.fn().mockResolvedValue({ side: 'внут' }) } as never,
        );
        expect(
          await priced.repair(workspaceId, { contactId: contact.id }),
        ).toBe(true);
        expect(
          (
            await db.telegramAdvertiserTagAssignment.findMany({
              where: { workspaceId, advertiserId: contact.id },
              select: { tagId: true },
            })
          )
            .map(({ tagId }) => tagId)
            .sort(),
        ).toEqual([internal.id, other.id].sort());
      } finally {
        await db.workspace.deleteMany({ where: { id: workspaceId } });
        await db.$disconnect();
      }
    });
  },
);
