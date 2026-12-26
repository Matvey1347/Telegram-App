import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { syncCrmDialogFolders } from './telegram-crm-folder-sync';

const database = process.env.CRM_FOLDER_TEST_DATABASE_URL;
if (database) {
  const target = new URL(database);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
    !/_test$/.test(target.pathname)
  )
    throw new Error('CRM folder tests require a disposable local database');
}

(database ? describe : describe.skip)(
  'sales status from Telegram folder',
  () => {
    let db: PrismaClient;
    const workspaceId = randomUUID(),
      accountId = randomUUID(),
      folderId = randomUUID();
    const ids = ['existing', 'new', 'manual', 'cleared', 'outside', 'merged'];
    const contacts = Object.fromEntries(ids.map((id) => [id, randomUUID()]));
    const conversations = Object.fromEntries(
      ids.map((id) => [id, randomUUID()]),
    );

    beforeAll(async () => {
      db = new PrismaClient({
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
      await db?.$disconnect();
    });

    it('handles initial membership, manual edits, re-entry and merged contacts', async () => {
      const sync = async (members: string[]) =>
        db.$transaction((tx) =>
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
      const members = ['existing', 'new', 'manual', 'cleared', 'merged'];
      await sync(members);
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
      let reportPid!: (pid: number) => void;
      const pidReady = new Promise<number>((resolve) => {
        reportPid = resolve;
      });
      const sync = db.$transaction(
        async (tx) => {
          const [backend] = await tx.$queryRaw<
            Array<{ pid: number }>
          >`SELECT pg_backend_pid() AS pid`;
          reportPid(backend.pid);
          await syncCrmDialogFolders(
            tx,
            {
              workspaceId,
              accountId,
              dialogs: [
                { peer: { telegramUserId: 'ZZ-20185-new' }, folderIds: [1] },
              ] as never,
            },
            new Map([['ZZ-20185-new', conversations.new]]),
          );
        },
        { timeout: 10000 },
      );
      try {
        const pid = await pidReady;
        let blocked = false;
        for (let attempt = 0; attempt < 100 && !blocked; attempt += 1) {
          const [row] = await db.$queryRaw<
            Array<{ blocked: boolean }>
          >`SELECT cardinality(pg_blocking_pids(${pid})) > 0 AS blocked`;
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
