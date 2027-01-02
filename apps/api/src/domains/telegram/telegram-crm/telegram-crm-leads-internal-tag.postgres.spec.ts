import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { assignLeadsInternalTag } from './telegram-crm-leads-internal-tag';
import { TelegramCrmSalesWorkflowService } from './telegram-crm-sales-workflow.service';
import { TelegramCrmTagCommandService } from './telegram-crm-tag-command.service';
import { ensureCrmPeerCard } from './telegram-crm-peer-card';
import { syncPurchasedCrmTags } from './telegram-crm-system-tags.service';
import type { PrismaService } from '../../../prisma/prisma.service';

const database =
  process.env.CRM_TAG_TEST_DATABASE_URL ??
  process.env.PUBLICATION_TEST_DATABASE_URL;
if (database) {
  const target = new URL(database);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
    !/(_qa_|_test$)/.test(target.pathname)
  ) {
    throw new Error('CRM tag tests require an isolated local test database');
  }
}

(database ? describe : describe.skip)(
  'LEADS internal tag on PostgreSQL',
  () => {
    it('keeps an adopted legacy tag protected after renaming', async () => {
      const db = testPrismaClient({ adapter: new PrismaPg({ connectionString: database! }) });
      const workspaceId = `zz-legacy-${randomUUID()}`;
      try {
        await db.workspace.create({ data: { id: workspaceId, name: 'ZZ legacy tag' } });
        const contact = await db.telegramAdvertiser.create({ data: { workspaceId, displayName: 'ZZ test' } });
        const tag = await db.telegramAdvertiserTag.create({ data: { workspaceId, name: 'внут' } });
        await db.$transaction((tx) => assignLeadsInternalTag(tx, workspaceId, { contactId: contact.id }));
        await db.telegramAdvertiserTag.update({ where: { id: tag.id }, data: { name: 'renamed' } });
        expect((await db.telegramAdvertiserTag.findUniqueOrThrow({ where: { id: tag.id } })).audienceKey).toBe('внут');
      } finally {
        await db.workspace.deleteMany({ where: { id: workspaceId } });
        await db.$disconnect();
      }
    });

    it('creates the correct tag, preserves it on leads and repairs a missing assignment', async () => {
      const db = testPrismaClient({
        adapter: new PrismaPg({ connectionString: database! }),
      });
      const suffix = randomUUID();
      const workspaceId = `zz-tag-${suffix}`;
      const userId = `zz-user-${suffix}`;
      const authorization = {
        require: jest
          .fn()
          .mockResolvedValue({ workspaceId, memberId: 'member' }),
        context: jest
          .fn()
          .mockResolvedValue({ workspaceId, memberId: 'member' }),
        scope: jest.fn().mockResolvedValue({}),
        can: jest.fn().mockResolvedValue(true),
        requireOwnOrAny: jest.fn().mockResolvedValue(undefined),
      };
      const events = { emit: jest.fn() };
      const cache = { clearWorkspacePath: jest.fn() };
      const workflow = new TelegramCrmSalesWorkflowService(
        db as unknown as PrismaService,
        authorization as never,
        events as never,
        cache as never,
      );
      const tags = new TelegramCrmTagCommandService(
        db as unknown as PrismaService,
        authorization as never,
      );
      try {
        await db.workspace.create({
          data: { id: workspaceId, name: 'ZZ internal tag test' },
        });
        await db.user.create({
          data: {
            id: userId,
            email: `zz-${suffix}@example.test`,
            name: 'ZZ test',
            passwordHash: 'unused',
          },
        });
        const account = await db.telegramUserAccountIntegration.create({
          data: {
            workspaceId,
            label: 'ZZ test',
            apiId: '0',
            apiHashEncrypted: 'ZZ',
            apiHashIv: 'ZZ',
            apiHashAuthTag: 'ZZ',
            crmSyncEnabled: false,
            crmSendEnabled: false,
            mtprotoPublishingEnabled: false,
          },
        });
        const contact = await db.telegramAdvertiser.create({
          data: { workspaceId, displayName: 'ZZ test' },
        });
        const peer = await db.telegramCrmPeer.create({
          data: { workspaceId, contactId: contact.id, telegramUserId: suffix },
        });
        const conversation = await db.telegramCrmConversation.create({
          data: {
            workspaceId,
            contactId: contact.id,
            telegramCrmPeerId: peer.id,
            mtprotoAccountId: account.id,
            telegramDialogId: suffix,
          },
        });
        const external = await db.telegramAdvertiserTag.create({
          data: { workspaceId, name: 'внут', audienceKey: 'внеш' },
        });

        await db.telegramAdvertiserTag.create({ data: { workspaceId, name: 'Внутренний' } });
        await workflow.setStatus(userId, conversation.id, {
          manualStatus: 'LEADS',
        });
        const internal = await db.telegramAdvertiserTag.findFirstOrThrow({
          where: { workspaceId, audienceKey: 'внут' },
        });
        expect(internal.id).not.toBe(external.id);
        expect(
          await db.telegramAdvertiserTagAssignment.count({
            where: {
              workspaceId,
              advertiserId: contact.id,
              tagId: internal.id,
            },
          }),
        ).toBe(1);
        const ordinary = await db.telegramAdvertiserTag.create({
          data: { workspaceId, name: 'ZZ ordinary' },
        });
        await tags.setTags(userId, contact.id, {
          tagIds: [ordinary.id, external.id],
        });
        // A manual audience choice replaces the automatic LEADS tag.
        expect(
          (
            await tags.setTags(userId, contact.id, { tagIds: [external.id] })
          ).map(
            ({ id }) => id,
          ),
        ).toEqual([external.id]);
        await workflow.setStatus(userId, conversation.id, {
          manualStatus: 'LEADS',
        });
        expect(
          await db.telegramAdvertiserTagAssignment.count({
            where: {
              workspaceId,
              advertiserId: contact.id,
              tagId: internal.id,
            },
          }),
        ).toBe(0);
        await expect(tags.deleteTag(userId, internal.id)).rejects.toThrow();
        await tags.setTags(userId, contact.id, { tagIds: [] });
        await workflow.setStatus(userId, conversation.id, {
          manualStatus: 'LEADS',
        });
        expect(
          await db.telegramAdvertiserTagAssignment.count({
            where: {
              workspaceId,
              advertiserId: contact.id,
              tagId: internal.id,
            },
          }),
        ).toBe(1);
        expect(events.emit).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'contact.updated',
            tagsChanged: true,
          }),
        );
        expect(cache.clearWorkspacePath).toHaveBeenCalledWith(
          workspaceId,
          '/telegram-crm/contacts',
        );
        events.emit.mockClear();
        cache.clearWorkspacePath.mockClear();
        await workflow.setStatus(userId, conversation.id, {
          manualStatus: 'LEADS',
        });
        expect(events.emit).not.toHaveBeenCalled();
        expect(cache.clearWorkspacePath).not.toHaveBeenCalled();

        const otherPeer = await db.telegramCrmPeer.create({
          data: { workspaceId, telegramUserId: `unlinked-${suffix}` },
        });
        const unlinked = await db.telegramCrmConversation.create({
          data: {
            workspaceId,
            telegramCrmPeerId: otherPeer.id,
            mtprotoAccountId: account.id,
            telegramDialogId: `unlinked-${suffix}`,
          },
        });
        await workflow.setStatus(userId, unlinked.id, {
          manualStatus: 'LEADS',
        });
        await tags.setConversationTags(userId, unlinked.id, { tagIds: [] });
        expect(
          await db.telegramCrmConversationTagAssignment.count({
            where: {
              workspaceId,
              conversationId: unlinked.id,
              tagId: internal.id,
            },
          }),
        ).toBe(1);
        await tags.addConversationTags(userId, unlinked.id, {
          tagIds: [external.id],
        });
        await workflow.setStatus(userId, unlinked.id, {
          manualStatus: 'LEADS',
        });
        expect(
          (
            await db.telegramCrmConversationTagAssignment.findMany({
              where: { workspaceId, conversationId: unlinked.id },
              select: { tagId: true },
            })
          ).map(({ tagId }) => tagId),
        ).toEqual([external.id]);
        const freeContact = await db.telegramAdvertiser.create({
          data: {
            workspaceId,
            displayName: 'ZZ reusable',
            telegramUsername: `zz_${suffix.replaceAll('-', '').slice(0, 20)}`,
          },
        });
        const transferPeer = await db.telegramCrmPeer.create({
          data: {
            workspaceId,
            telegramUserId: `transfer-${suffix}`,
            username: freeContact.telegramUsername,
          },
        });
        const transferDialog = await db.telegramCrmConversation.create({
          data: {
            workspaceId,
            telegramCrmPeerId: transferPeer.id,
            mtprotoAccountId: account.id,
            telegramDialogId: `transfer-${suffix}`,
          },
        });
        await tags.setTags(userId, freeContact.id, { tagIds: [external.id] });
        await tags.setConversationTags(userId, transferDialog.id, {
          tagIds: [internal.id],
        });
        await db.$transaction((tx) =>
          ensureCrmPeerCard(tx, {
            workspaceId,
            peerId: transferPeer.id,
            stage: 'LEAD',
            fallback: { ownerMemberId: null, userId },
          }),
        );
        expect(
          (
            await db.telegramAdvertiserTagAssignment.findMany({
              where: { workspaceId, advertiserId: freeContact.id },
              select: { tagId: true },
            })
          ).map(({ tagId }) => tagId),
        ).toEqual([external.id]);
        await db.telegramAdCrmWorkspaceSettings.create({
          data: { workspaceId, purchaseTagId: internal.id },
        });
        await db.$transaction((tx) =>
          syncPurchasedCrmTags(tx, workspaceId, freeContact.id),
        );
        expect(
          (
            await db.telegramAdvertiserTagAssignment.findMany({
              where: { workspaceId, advertiserId: freeContact.id },
              select: { tagId: true },
            })
          ).map(({ tagId }) => tagId),
        ).toEqual([external.id]);
        const autoContact = await db.telegramAdvertiser.create({
          data: {
            workspaceId,
            displayName: 'ZZ automatic',
            telegramUsername: `za_${suffix.replaceAll('-', '').slice(0, 20)}`,
          },
        });
        await db.telegramAdvertiserTagAssignment.create({
          data: {
            workspaceId,
            advertiserId: autoContact.id,
            tagId: internal.id,
          },
        });
        const manualPeer = await db.telegramCrmPeer.create({
          data: {
            workspaceId,
            telegramUserId: `manual-${suffix}`,
            username: autoContact.telegramUsername,
          },
        });
        const manualDialog = await db.telegramCrmConversation.create({
          data: {
            workspaceId,
            telegramCrmPeerId: manualPeer.id,
            mtprotoAccountId: account.id,
            telegramDialogId: `manual-${suffix}`,
          },
        });
        await tags.setConversationTags(userId, manualDialog.id, {
          tagIds: [external.id],
        });
        await db.$transaction((tx) =>
          ensureCrmPeerCard(tx, {
            workspaceId,
            peerId: manualPeer.id,
            stage: 'LEAD',
            fallback: { ownerMemberId: null, userId },
          }),
        );
        expect(
          (
            await db.telegramAdvertiserTagAssignment.findMany({
              where: { workspaceId, advertiserId: autoContact.id },
              select: { tagId: true },
            })
          ).map(({ tagId }) => tagId),
        ).toEqual([external.id]);
        const autoExternal = await db.telegramAdvertiser.create({
          data: {
            workspaceId,
            displayName: 'ZZ automatic external',
            telegramUsername: `zb_${suffix.replaceAll('-', '').slice(0, 20)}`,
          },
        });
        await db.telegramAdvertiserTagAssignment.create({
          data: { workspaceId, advertiserId: autoExternal.id, tagId: external.id },
        });
        const manualInternalPeer = await db.telegramCrmPeer.create({
          data: { workspaceId, telegramUserId: `manual-internal-${suffix}`, username: autoExternal.telegramUsername },
        });
        const manualInternalDialog = await db.telegramCrmConversation.create({
          data: { workspaceId, telegramCrmPeerId: manualInternalPeer.id, mtprotoAccountId: account.id, telegramDialogId: `manual-internal-${suffix}` },
        });
        await tags.setConversationTags(userId, manualInternalDialog.id, { tagIds: [internal.id] });
        await db.$transaction((tx) => ensureCrmPeerCard(tx, {
          workspaceId, peerId: manualInternalPeer.id, stage: 'LEAD', fallback: { ownerMemberId: null, userId: null },
        }));
        expect(await db.telegramAdvertiserTagAssignment.findMany({
          where: { workspaceId, advertiserId: autoExternal.id }, select: { tagId: true, assignedByUserId: true },
        })).toEqual([{ tagId: internal.id, assignedByUserId: userId }]);
        expect(events.emit).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'conversation.metadataChanged',
            tagsChanged: true,
          }),
        );
        const failedContact = await db.telegramAdvertiser.create({
          data: { workspaceId, displayName: 'ZZ rollback' },
        });
        const failedPeer = await db.telegramCrmPeer.create({
          data: {
            workspaceId,
            contactId: failedContact.id,
            telegramUserId: `failed-${suffix}`,
          },
        });
        const failedConversation = await db.telegramCrmConversation.create({
          data: {
            workspaceId,
            contactId: failedContact.id,
            telegramCrmPeerId: failedPeer.id,
            mtprotoAccountId: account.id,
            telegramDialogId: `failed-${suffix}`,
          },
        });
        await db.$executeRawUnsafe(
          `ALTER TABLE "TelegramAdvertiserActivity" ADD CONSTRAINT zz_leads_test_failure CHECK ("title" <> 'Sales status changed') NOT VALID`,
        );
        try {
          await expect(
            workflow.setStatus(userId, failedConversation.id, {
              manualStatus: 'LEADS',
            }),
          ).rejects.toThrow();
          expect(
            (
              await db.telegramAdvertiser.findUniqueOrThrow({
                where: { id: failedContact.id },
              })
            ).manualSalesStatus,
          ).toBeNull();
          expect(
            await db.telegramAdvertiserTagAssignment.count({
              where: {
                workspaceId,
                advertiserId: failedContact.id,
                tagId: internal.id,
              },
            }),
          ).toBe(0);
        } finally {
          await db.$executeRawUnsafe(
            'ALTER TABLE "TelegramAdvertiserActivity" DROP CONSTRAINT zz_leads_test_failure',
          );
        }
      } finally {
        await db.workspace.deleteMany({ where: { id: workspaceId } });
        await db.user.deleteMany({ where: { id: userId } });
        await db.$disconnect();
      }
    });
  },
);
