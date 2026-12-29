import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { syncCrmDialogFolders } from './telegram-crm-folder-sync';
import { TelegramCrmDialogBatchWriter } from './telegram-crm-dialog-batch-writer.service';
import { TelegramCrmMessageBatchWriter } from './telegram-crm-message-batch-writer.service';
import { reconcileLeadsFolderStatus } from './telegram-crm-folder-leads-sync';

const database =
  process.env.CRM_FOLDER_TEST_DATABASE_URL ??
  process.env.PUBLICATION_TEST_DATABASE_URL;
if (database) {
  const target = new URL(database);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
    !/(_qa_|_test$)/.test(target.pathname)
  )
    throw new Error('CRM folder tests require a disposable local database');
}

(database ? describe : describe.skip)(
  'sales status from Telegram folder',
  () => {
    let db: PrismaClient;
    const userIds: string[] = [];
    const workspaceId = randomUUID(),
      accountId = randomUUID(),
      folderId = randomUUID();
    const ids = ['existing', 'new', 'manual', 'cleared', 'outside', 'merged'];
    const contacts = Object.fromEntries(ids.map((id) => [id, randomUUID()]));
    const conversations = Object.fromEntries(
      ids.map((id) => [id, randomUUID()]),
    );

    beforeAll(async () => {
      db = testPrismaClient({
        adapter: new PrismaPg({ connectionString: database! }),
      });
      await db.workspace.create({
        data: { id: workspaceId, name: 'ZZ-20185-test' },
      });
      await db.telegramUserAccountIntegration.create({
        data: {
          id: accountId,
          workspaceId,
          label: 'ZZ-20185-test',
          apiId: '1',
          apiHashEncrypted: 'x',
          apiHashIv: 'x',
          apiHashAuthTag: 'x',
        },
      });
      await db.telegramCrmFolder.create({
        data: {
          id: folderId,
          workspaceId,
          mtprotoAccountId: accountId,
          telegramFolderId: 1,
          name: 'Заливы',
        },
      });
      for (const id of ids) {
        await db.telegramAdvertiser.create({
          data: {
            id: contacts[id],
            workspaceId,
            displayName: `ZZ-20185-${id}`,
            manualSalesStatus: id === 'manual' ? 'VP' : null,
            salesStatusChangedAt: id === 'cleared' ? new Date() : null,
          },
        });
        const peer = await db.telegramCrmPeer.create({
          data: {
            workspaceId,
            telegramUserId: `ZZ-20185-${id}`,
            contactId: id === 'outside' ? null : contacts[id],
          },
        });
        await db.telegramCrmConversation.create({
          data: {
            id: conversations[id],
            workspaceId,
            mtprotoAccountId: accountId,
            telegramCrmPeerId: peer.id,
            telegramDialogId: `ZZ-20185-${id}`,
            contactId: id === 'outside' ? null : contacts[id],
          },
        });
      }
      await db.telegramCrmPeer.create({
        data: {
          workspaceId,
          telegramUserId: 'ZZ-20185-merged-2',
          contactId: contacts.merged,
        },
      });
      await db.telegramCrmConversationFolder.create({
        data: {
          workspaceId,
          mtprotoAccountId: accountId,
          folderId,
          conversationId: conversations.existing,
        },
      });
    });

    afterAll(async () => {
      try {
        await db?.workspace.deleteMany({ where: { id: workspaceId } });
        await db?.user.deleteMany({ where: { id: { in: userIds } } });
        expect(await db.workspace.count({ where: { id: workspaceId } })).toBe(
          0,
        );
        expect(await db.user.count({ where: { id: { in: userIds } } })).toBe(0);
      } finally {
        await db?.$disconnect();
      }
    });

    it('handles initial membership, manual edits, re-entry and merged contacts', async () => {
      const sync = async (members: string[]) => {
        await db.$transaction((tx) =>
          syncCrmDialogFolders(
            tx,
            {
              workspaceId,
              accountId,
              dialogs: ids.map((id) => ({
                peer: { telegramUserId: `ZZ-20185-${id}` },
                folderIds: members.includes(id) ? [1] : [],
              })) as never,
            },
            new Map(ids.map((id) => [`ZZ-20185-${id}`, conversations[id]])),
          ),
        );
        await reconcileLeadsFolderStatus(
          db as never,
          { workspaceId, mtprotoAccountId: accountId },
          ids.map((id) => conversations[id]),
          false,
        );
      };
      const status = async (id: string) =>
        (
          await db.telegramAdvertiser.findUniqueOrThrow({
            where: { id: contacts[id] },
          })
        ).manualSalesStatus;
      const marker = async (id: string) =>
        (
          await db.telegramCrmConversation.findUniqueOrThrow({
            where: { id: conversations[id] },
          })
        ).leadsFolderProcessed;
      const taggedContacts = async () =>
        (
          await db.telegramAdvertiserTagAssignment.findMany({
            where: { workspaceId, tag: { audienceKey: 'внут' } },
            select: { advertiserId: true },
          })
        ).map((row) => ids.find((id) => contacts[id] === row.advertiserId));
      const members = ['existing', 'new', 'manual', 'cleared', 'merged'];
      await sync(members);
      expect((await taggedContacts()).sort()).toEqual(['existing', 'new']);
      expect(await Promise.all(ids.map(status))).toEqual([
        'LEADS',
        'LEADS',
        'VP',
        null,
        null,
        null,
      ]);
      expect(await marker('merged')).toBeNull();
      await db.telegramAdvertiser.update({
        where: { id: contacts.new },
        data: { manualSalesStatus: null, salesStatusChangedAt: new Date() },
      });
      await sync(members);
      expect(await status('new')).toBeNull();
      await sync(members.filter((id) => id !== 'new' && id !== 'existing'));
      expect(await status('existing')).toBe('LEADS');
      expect(await marker('new')).toBe(false);
      await sync(members);
      expect(await status('new')).toBe('LEADS');
      await sync([...members, 'outside']);
      expect(
        (
          await db.telegramCrmConversation.findUniqueOrThrow({
            where: { id: conversations.outside },
          })
        ).manualSalesStatus,
      ).toBe('LEADS');
      const taggedConversations = () =>
        db.telegramCrmConversationTagAssignment.findMany({
          where: { workspaceId, tag: { audienceKey: 'внут' } },
          select: { conversationId: true },
        });
      expect(await taggedConversations()).toEqual([
        { conversationId: conversations.outside },
      ]);
      // Already processed members are never tagged again: no bulk write on sync.
      await db.telegramAdvertiserTagAssignment.deleteMany({
        where: { workspaceId, advertiserId: contacts.existing },
      });
      await sync([...members, 'outside']);
      expect(await taggedContacts()).toEqual(['new']);
    });

    it.each([false, true])(
      'preserves the folder status when an unlinked chat is imported (previously processed: %s)',
      async (previouslyProcessed) => {
        const userId = randomUUID(),
          peerId = randomUUID(),
          conversationId = randomUUID();
        const telegramUserId = `ZZ-20185-import-${previouslyProcessed}`;
        userIds.push(userId);
        await db.user.create({
          data: {
            id: userId,
            email: `${userId}@example.test`,
            name: 'ZZ-20185-test',
            passwordHash: 'x',
          },
        });
        await db.telegramCrmPeer.create({
          data: { id: peerId, workspaceId, telegramUserId },
        });
        await db.telegramCrmConversation.create({
          data: {
            id: conversationId,
            workspaceId,
            mtprotoAccountId: accountId,
            telegramCrmPeerId: peerId,
            telegramDialogId: telegramUserId,
            manualSalesStatus: previouslyProcessed ? 'LEADS' : null,
            leadsFolderProcessed: previouslyProcessed ? true : null,
          },
        });
        const writer = new TelegramCrmDialogBatchWriter(
          db as never,
          new TelegramCrmMessageBatchWriter({ emit: jest.fn() } as never),
        );
        await writer.store({
          workspaceId,
          accountId,
          autoContact: { ownerMemberId: null, createdByUserId: userId },
          preserveUnread: true,
          dialogs: [
            {
              peer: {
                telegramUserId,
                telegramAccessHash: '1',
                username: null,
                firstName: 'ZZ-20185',
                lastName: null,
                photoUrl: null,
              },
              telegramDialogId: telegramUserId,
              unreadCount: 0,
              lastMessage: null,
              folderIds: [1],
            },
          ],
          advanceCheckpoint: async () => {},
        });
        const conversation = await db.telegramCrmConversation.findUniqueOrThrow(
          { where: { id: conversationId }, include: { contact: true } },
        );
        expect(conversation.contact?.manualSalesStatus).toBe('LEADS');
        expect(
          await db.telegramAdvertiserTagAssignment.count({
            where: {
              workspaceId,
              advertiserId: conversation.contactId!,
              tag: { audienceKey: 'внут' },
            },
          }),
        ).toBe(1);
        expect(conversation.leadsFolderProcessed).toBe(true);
      },
    );

    it('assigns the folder status to a separate card without changing the existing shared card', async () => {
      const userId = randomUUID(),
        telegramUserId = 'ZZ-20185-import-shared';
      userIds.push(userId);
      await db.user.create({
        data: {
          id: userId,
          email: `${userId}@example.test`,
          name: 'ZZ-20185-test',
          passwordHash: 'x',
        },
      });
      await db.telegramAdvertiser.update({
        where: { id: contacts.merged },
        data: { telegramUsername: 'zz20185shared' },
      });
      const peer = await db.telegramCrmPeer.create({
        data: { workspaceId, telegramUserId, username: 'zz20185shared' },
      });
      const conversation = await db.telegramCrmConversation.create({
        data: {
          workspaceId,
          mtprotoAccountId: accountId,
          telegramCrmPeerId: peer.id,
          telegramDialogId: telegramUserId,
        },
      });
      const writer = new TelegramCrmDialogBatchWriter(
        db as never,
        new TelegramCrmMessageBatchWriter({ emit: jest.fn() } as never),
      );
      await writer.store({
        workspaceId,
        accountId,
        autoContact: { ownerMemberId: null, createdByUserId: userId },
        preserveUnread: true,
        dialogs: [
          {
            peer: {
              telegramUserId,
              telegramAccessHash: '1',
              username: 'zz20185shared',
              firstName: 'ZZ-20185',
              lastName: null,
              photoUrl: null,
            },
            telegramDialogId: telegramUserId,
            unreadCount: 0,
            lastMessage: null,
            folderIds: [1],
          },
        ],
        advanceCheckpoint: async () => {},
      });
      const after = await db.telegramCrmConversation.findUniqueOrThrow({
        where: { id: conversation.id },
      });
      expect(after.contactId).toBeTruthy();
      expect(after.contactId).not.toBe(contacts.merged);
      expect(after.leadsFolderProcessed).toBe(true);
      expect(
        (
          await db.telegramAdvertiser.findUniqueOrThrow({
            where: { id: after.contactId! },
          })
        ).manualSalesStatus,
      ).toBe('LEADS');
      expect(
        (
          await db.telegramAdvertiser.findUniqueOrThrow({
            where: { id: contacts.merged },
          })
        ).manualSalesStatus,
      ).toBeNull();
    });

    it('preserves a manual removal after interruption during folder re-entry', async () => {
      const contact = await db.telegramAdvertiser.create({
        data: {
          workspaceId,
          displayName: 'ZZ-20185-interrupted',
          salesStatusChangedAt: new Date('2026-01-01T00:00:00Z'),
        },
      });
      const peer = await db.telegramCrmPeer.create({
        data: {
          workspaceId,
          telegramUserId: 'ZZ-20185-interrupted',
          contactId: contact.id,
        },
      });
      const conversation = await db.telegramCrmConversation.create({
        data: {
          workspaceId,
          mtprotoAccountId: accountId,
          telegramCrmPeerId: peer.id,
          telegramDialogId: peer.telegramUserId,
          contactId: contact.id,
          leadsFolderProcessed: false,
        },
      });
      await db.telegramCrmConversationFolder.create({
        data: {
          workspaceId,
          mtprotoAccountId: accountId,
          folderId,
          conversationId: conversation.id,
        },
      });
      const interrupted = new Proxy(db, {
        get(target, property) {
          if (property === '$transaction')
            return async (
              fn: (tx: Prisma.TransactionClient) => Promise<unknown>,
            ) => {
              await target.$transaction(fn);
              throw new Error('interrupted after commit');
            };
          const value = Reflect.get(target, property, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
      const scope = { workspaceId, mtprotoAccountId: accountId };
      await expect(
        reconcileLeadsFolderStatus(
          interrupted as never,
          scope,
          [conversation.id],
          false,
        ),
      ).rejects.toThrow('interrupted after commit');
      expect(
        (
          await db.telegramAdvertiser.findUniqueOrThrow({
            where: { id: contact.id },
          })
        ).manualSalesStatus,
      ).toBe('LEADS');
      await db.telegramAdvertiser.update({
        where: { id: contact.id },
        data: { manualSalesStatus: null, salesStatusChangedAt: new Date() },
      });
      await reconcileLeadsFolderStatus(
        db as never,
        scope,
        [conversation.id],
        false,
      );
      expect(
        (
          await db.telegramAdvertiser.findUniqueOrThrow({
            where: { id: contact.id },
          })
        ).manualSalesStatus,
      ).toBeNull();
    });

    it.each([2, 3])(
      'rolls back the status when the sync becomes stale after %i checks',
      async (allowedChecks) => {
        const contact = await db.telegramAdvertiser.create({
          data: { workspaceId, displayName: 'ZZ-20185-stale-sync' },
        });
        const peer = await db.telegramCrmPeer.create({
          data: {
            workspaceId,
            telegramUserId: `ZZ-20185-stale-sync-${allowedChecks}`,
            contactId: contact.id,
          },
        });
        const conversation = await db.telegramCrmConversation.create({
          data: {
            workspaceId,
            mtprotoAccountId: accountId,
            telegramCrmPeerId: peer.id,
            telegramDialogId: peer.telegramUserId,
            contactId: contact.id,
            leadsFolderProcessed: false,
          },
        });
        await db.telegramCrmConversationFolder.create({
          data: {
            workspaceId,
            mtprotoAccountId: accountId,
            folderId,
            conversationId: conversation.id,
          },
        });
        let checks = 0;
        const changed = await reconcileLeadsFolderStatus(
          db as never,
          { workspaceId, mtprotoAccountId: accountId },
          [conversation.id],
          false,
          () => ++checks <= allowedChecks,
        );
        expect(changed).toBe(false);
        expect(
          (
            await db.telegramAdvertiser.findUniqueOrThrow({
              where: { id: contact.id },
            })
          ).manualSalesStatus,
        ).toBeNull();
        expect(
          (
            await db.telegramCrmConversation.findUniqueOrThrow({
              where: { id: conversation.id },
            })
          ).leadsFolderProcessed,
        ).toBe(false);
      },
    );

    it('does not mark an unlinked conversation whose peer already belongs to a shared card', async () => {
      const peer = await db.telegramCrmPeer.create({
        data: {
          workspaceId,
          telegramUserId: 'ZZ-20185-stale',
          contactId: contacts.merged,
        },
      });
      const conversation = await db.telegramCrmConversation.create({
        data: {
          workspaceId,
          mtprotoAccountId: accountId,
          telegramCrmPeerId: peer.id,
          telegramDialogId: 'ZZ-20185-stale',
        },
      });
      await db.telegramCrmConversationFolder.create({
        data: {
          workspaceId,
          mtprotoAccountId: accountId,
          folderId,
          conversationId: conversation.id,
        },
      });
      await reconcileLeadsFolderStatus(
        db as never,
        { workspaceId, mtprotoAccountId: accountId },
        [conversation.id],
        false,
      );
      const after = await db.telegramCrmConversation.findUniqueOrThrow({
        where: { id: conversation.id },
      });
      expect(after.manualSalesStatus).toBeNull();
      expect(after.leadsFolderProcessed).toBeNull();
      expect(
        (
          await db.telegramAdvertiser.findUniqueOrThrow({
            where: { id: contacts.merged },
          })
        ).manualSalesStatus,
      ).toBeNull();
    });

    it('does not deadlock or overwrite a concurrent manual change', async () => {
      await db.telegramAdvertiser.update({
        where: { id: contacts.new },
        data: { manualSalesStatus: null, salesStatusChangedAt: null },
      });
      await db.telegramCrmConversation.update({
        where: { id: conversations.new },
        data: { leadsFolderProcessed: null },
      });
      let unlock!: () => void;
      let locked!: () => void;
      const contactLocked = new Promise<void>((resolve) => {
        locked = resolve;
      });
      const continueManual = new Promise<void>((resolve) => {
        unlock = resolve;
      });
      const manual = db.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM "TelegramAdvertiser" WHERE id = ${contacts.new} FOR UPDATE`;
          locked();
          await continueManual;
          await tx.telegramCrmConversation.update({
            where: { id: conversations.new },
            data: { salesStatusChangedAt: new Date() },
          });
          await tx.telegramAdvertiser.update({
            where: { id: contacts.new },
            data: { manualSalesStatus: 'VP', salesStatusChangedAt: new Date() },
          });
        },
        { timeout: 10000 },
      );
      await contactLocked;
      const sync = (async () => {
        await db.$transaction(
          async (tx) => {
            await syncCrmDialogFolders(
              tx,
              {
                workspaceId,
                accountId,
                dialogs: [
                  {
                    peer: { telegramUserId: 'ZZ-20185-new' },
                    folderIds: [1],
                    muteUntil: 100,
                  },
                ] as never,
              },
              new Map([['ZZ-20185-new', conversations.new]]),
            );
          },
          { timeout: 10000 },
        );
        await reconcileLeadsFolderStatus(
          db as never,
          { workspaceId, mtprotoAccountId: accountId },
          [conversations.new],
          false,
        );
      })();
      try {
        let blocked = false;
        for (let attempt = 0; attempt < 100 && !blocked; attempt += 1) {
          const [row] = await db.$queryRaw<
            Array<{ blocked: boolean }>
          >`SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0) AS blocked`;
          blocked = row.blocked;
          if (!blocked) await new Promise((resolve) => setTimeout(resolve, 20));
        }
        expect(blocked).toBe(true);
      } finally {
        unlock();
      }
      await Promise.all([manual, sync]);
      expect(
        (
          await db.telegramAdvertiser.findUniqueOrThrow({
            where: { id: contacts.new },
          })
        ).manualSalesStatus,
      ).toBe('VP');
    });
  },
);
