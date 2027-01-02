import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { assignLeadAudienceTag } from '@api/domains/telegram/telegram-crm/lead-discovery/lead-audience-tag';
import { TelegramCrmTagCommandService } from '@api/domains/telegram/telegram-crm/telegram-crm-tag-command.service';
import { TelegramCrmContactMergeService } from '@api/domains/telegram/telegram-crm/telegram-crm-contact-merge.service';
import { TelegramCrmInboxCommandService } from '@api/domains/telegram/telegram-crm/telegram-crm-inbox-command.service';
import { TelegramCrmPeerService } from '@api/domains/telegram/telegram-crm/telegram-crm-peer.service';
import { syncPurchasedCrmTags } from '@api/domains/telegram/telegram-crm/telegram-crm-system-tags.service';
import { syncLegacyCrmPeer } from '@api/domains/telegram/telegram-crm/telegram-crm-legacy-peer';

export async function setupAudienceFixture(
  db: PrismaClient,
  workspaceId: string,
  userId: string,
  mode: string,
) {
  await db.workspace.create({
    data: { id: workspaceId, name: 'ZZ 304' },
  });
  const contact = await db.telegramAdvertiser.create({
    data: {
      workspaceId,
      displayName: 'ZZ client',
      telegramUsername: `zz_${randomUUID().replaceAll('-', '')}`,
    },
  });
  const [internal, external] = await Promise.all(
    ['внут', 'внеш'].map((audienceKey) =>
      db.telegramAdvertiserTag.create({
        data: {
          workspaceId,
          name: audienceKey,
          audienceKey:
            mode === 'legacy-tag' ||
            (mode === 'legacy-protection' && audienceKey === 'внут')
              ? null
              : audienceKey,
        },
      }),
    ),
  );
  if (mode === 'legacy-protection')
    await db.telegramAdvertiserTagAssignment.create({
      data: { workspaceId, advertiserId: contact.id, tagId: internal.id },
    });
  await db.$transaction((tx) =>
    assignLeadAudienceTag(tx, workspaceId, contact.id, 'EXTERNAL'),
  );
  if (
    [
      'merge-same-legacy',
      'merge-same-manual',
      'merge-newer',
      'promote-same-legacy',
      'promote-newer',
      'peer-newer',
    ].includes(mode)
  ) {
    await db.telegramAdvertiserTagAssignment.updateMany({
      where: { workspaceId, advertiserId: contact.id, tagId: external.id },
      data: {
        audienceSource: 'PRICE_OFFER',
        audiencePriceAt: new Date('2024-12-01'),
        audiencePriceMessageId: 'old',
      },
    });
  }
  if (mode === 'conflicted-pending')
    await db.telegramAdvertiserTagAssignment.create({
      data: { workspaceId, advertiserId: contact.id, tagId: internal.id },
    });
  if (
    ![
      'automatic',
      'legacy-tag',
      'legacy-protection',
      'conflicted-pending',
      'notify',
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
    ].includes(mode)
  ) {
    await db.user.create({
      data: {
        id: userId,
        email: `${userId}@example.test`,
        name: 'ZZ',
        passwordHash: 'unused',
      },
    });
    const authorization = {
      require: jest.fn().mockResolvedValue({ workspaceId, memberId: 'member' }),
      context: jest.fn().mockResolvedValue({ workspaceId, memberId: 'member' }),
      scope: jest.fn().mockResolvedValue({}),
      can: jest.fn().mockResolvedValue(true),
      requireOwnOrAny: jest.fn().mockResolvedValue(undefined),
    };
    const commands = new TelegramCrmTagCommandService(
      db as never,
      authorization as never,
    );
    const selectedContact = [
      'merge',
      'merge-deleted',
      'merge-priced',
      'merge-remove',
      'merge-bulk',
      'merge-same-legacy',
      'merge-same-manual',
      'merge-newer',
    ].includes(mode)
      ? await db.telegramAdvertiser.create({
          data: { workspaceId, displayName: 'ZZ source' },
        })
      : contact;
    if (
      mode === 'promote' ||
      mode === 'promote-deleted' ||
      mode === 'promote-priced' ||
      mode === 'promote-remove' ||
      mode === 'promote-bulk' ||
      mode === 'promote-same-legacy' ||
      mode === 'promote-newer' ||
      mode === 'peer-newer' ||
      mode === 'peer-attach' ||
      mode === 'peer-attach-remove' ||
      mode === 'legacy-attach'
    ) {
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
        data: {
          workspaceId,
          telegramUserId: '456',
          username: contact.telegramUsername,
        },
      });
      const dialog = await db.telegramCrmConversation.create({
        data: {
          workspaceId,
          telegramCrmPeerId: peer.id,
          mtprotoAccountId: account.id,
          telegramDialogId: '456',
        },
      });
      if (
        mode === 'promote-remove' ||
        mode === 'promote-bulk' ||
        mode === 'peer-attach-remove'
      ) {
        await commands.setConversationTags(userId, dialog.id, {
          tagIds: [],
          audienceSelectionChanged: true,
        });
        if (mode === 'promote-bulk')
          await commands.setConversationTags(
            userId,
            dialog.id,
            { tagIds: [internal.id] },
            true,
          );
      } else if (
        ['promote-same-legacy', 'promote-newer', 'peer-newer'].includes(mode)
      ) {
        await db.telegramCrmConversationTagAssignment.create({
          data: {
            workspaceId,
            conversationId: dialog.id,
            tagId: mode === 'promote-same-legacy' ? external.id : internal.id,
            audienceSource:
              mode === 'promote-same-legacy' ? null : 'PRICE_OFFER',
            audiencePriceAt:
              mode === 'promote-same-legacy' ? null : new Date('2025-01-02'),
            audiencePriceMessageId:
              mode === 'promote-same-legacy' ? null : 'newer',
          },
        });
      } else if (
        mode === 'promote-priced' ||
        mode === 'peer-attach' ||
        mode === 'legacy-attach'
      ) {
        await db.telegramCrmConversationTagAssignment.create({
          data: {
            workspaceId,
            conversationId: dialog.id,
            tagId: internal.id,
            audienceSource: 'PRICE_OFFER',
          },
        });
      } else
        await commands.setConversationTags(userId, dialog.id, {
          tagIds: [external.id],
        });
      if (mode === 'promote-deleted') {
        await db.user.delete({ where: { id: userId } });
        await db.user.create({
          data: {
            id: `${userId}-merge`,
            email: `${userId}-merge@example.test`,
            name: 'ZZ',
            passwordHash: 'unused',
          },
        });
      }
      if (mode === 'legacy-attach') {
        await db.$transaction((tx) =>
          syncLegacyCrmPeer(tx, {
            workspaceId,
            contactId: contact.id,
            telegramUserId: '456',
            telegramUserIdSpecified: true,
            username: peer.username,
            usernameSpecified: true,
          }),
        );
      } else if (
        mode === 'peer-attach' ||
        mode === 'peer-attach-remove' ||
        mode === 'peer-newer'
      ) {
        await new TelegramCrmPeerService(
          db as never,
          authorization as never,
        ).upsert(
          userId,
          { telegramUserId: '456', contactId: contact.id },
          { manualAttach: true, expectedContactId: null },
        );
      } else {
        const inbox = new TelegramCrmInboxCommandService(
          db as never,
          authorization as never,
          { emit: jest.fn() } as never,
        );
        await inbox.promote(
          mode === 'promote-deleted' ? `${userId}-merge` : userId,
          peer.id,
          { stage: 'NEW' },
        );
      }
    } else if (
      ['merge-same-legacy', 'merge-same-manual', 'merge-newer'].includes(mode)
    ) {
      await db.telegramAdvertiserTagAssignment.create({
        data: {
          workspaceId,
          advertiserId: selectedContact.id,
          tagId: mode === 'merge-newer' ? internal.id : external.id,
          audienceSource:
            mode === 'merge-same-legacy'
              ? null
              : mode === 'merge-same-manual'
                ? 'MANUAL'
                : 'PRICE_OFFER',
          audiencePriceAt:
            mode === 'merge-newer' ? new Date('2025-01-02') : null,
          audiencePriceMessageId: mode === 'merge-newer' ? 'newer' : null,
        },
      });
    } else if (mode === 'merge-priced') {
      await db.telegramAdvertiserTagAssignment.create({
        data: {
          workspaceId,
          advertiserId: selectedContact.id,
          tagId: internal.id,
          audienceSource: 'PRICE_OFFER',
        },
      });
    } else if (
      mode === 'manual-remove' ||
      mode === 'merge-remove' ||
      mode === 'merge-bulk'
    ) {
      await commands.setTags(
        userId,
        mode === 'merge-bulk' ? contact.id : selectedContact.id,
        {
          tagIds: [],
          audienceSelectionChanged: true,
        },
      );
      if (mode === 'merge-bulk')
        await commands.setTags(
          userId,
          contact.id,
          { tagIds: [internal.id] },
          true,
        );
      if (mode === 'manual-remove') {
        await db.$transaction((tx) =>
          assignLeadAudienceTag(tx, workspaceId, contact.id, 'EXTERNAL'),
        );
        await db.telegramAdCrmWorkspaceSettings.create({
          data: { workspaceId, purchaseTagId: internal.id },
        });
        await db.$transaction((tx) =>
          syncPurchasedCrmTags(tx, workspaceId, contact.id),
        );
      }
    } else if (mode === 'list-unchanged') {
      const ordinary = await db.telegramAdvertiserTag.create({
        data: { workspaceId, name: 'ZZ ordinary' },
      });
      await commands.setTags(userId, contact.id, {
        tagIds: [external.id, ordinary.id],
        audienceSelectionChanged: false,
      });
    } else {
      await commands.setTags(userId, selectedContact.id, {
        tagIds: [external.id],
      });
    }
    if (
      [
        'merge',
        'merge-deleted',
        'merge-priced',
        'merge-remove',
        'merge-bulk',
        'merge-same-legacy',
        'merge-same-manual',
        'merge-newer',
      ].includes(mode)
    ) {
      if (mode === 'merge-deleted') {
        await db.user.delete({ where: { id: userId } });
        await db.user.create({
          data: {
            id: `${userId}-merge`,
            email: `${userId}-merge@example.test`,
            name: 'ZZ',
            passwordHash: 'unused',
          },
        });
      }
      const merge = new TelegramCrmContactMergeService(
        db as never,
        {
          requireEditContact: jest.fn().mockResolvedValue(workspaceId),
          refreshEditScope: jest.fn().mockResolvedValue({ workspaceId }),
        } as never,
        { emit: jest.fn() } as never,
      );
      await merge.merge(
        mode === 'merge-deleted' ? `${userId}-merge` : userId,
        contact.id,
        selectedContact.id,
      );
    }
    if (mode === 'repair')
      await db.telegramAdvertiserTagAssignment.create({
        data: {
          workspaceId,
          advertiserId: contact.id,
          tagId: internal.id,
        },
      });
    else if (mode !== 'merge-deleted' && mode !== 'promote-deleted')
      await db.user.delete({ where: { id: userId } });
  }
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
  const input = {
    workspaceId,
    conversationId: conversation.id,
    mtprotoAccountId: account.id,
    telegramMessageId: '1',
    direction: 'OUTBOUND' as const,
    origin: 'TELEGRAM_SYNC' as const,
    sentAt: '2025-01-01T00:00:00.000Z',
    text:
      mode === 'linked-no-price'
        ? 'hello'
        : 'Перший — 205 грн\nРеклама на 48 годин',
  };
  return { contact, internal, external, account, conversation, input };
}
