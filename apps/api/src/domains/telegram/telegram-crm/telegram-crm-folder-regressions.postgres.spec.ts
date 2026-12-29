import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { TelegramCrmDialogBatchWriter } from './telegram-crm-dialog-batch-writer.service';
import { TelegramCrmMessageBatchWriter } from './telegram-crm-message-batch-writer.service';
import { TelegramCrmInboxCommandService } from './telegram-crm-inbox-command.service';
import { reconcileLeadsFolderStatus } from './telegram-crm-folder-leads-sync';
import * as folderLeads from './telegram-crm-folder-leads-sync';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
jest.setTimeout(30000);
const database =
  process.env.CRM_FOLDER_TEST_DATABASE_URL ??
  process.env.PUBLICATION_TEST_DATABASE_URL;
if (
  database &&
  (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(database).hostname) ||
    !/(_qa_|_test$)/.test(new URL(database).pathname))
)
  throw new Error('Disposable local database required');
const db = database
  ? testPrismaClient({ adapter: new PrismaPg({ connectionString: database }) })
  : (null as unknown as PrismaClient);
(database ? describe : describe.skip)('folder status regressions', () => {
  const w = randomUUID(),
    a = randomUUID(),
    f = randomUUID(),
    u = randomUUID();
  const scope = { workspaceId: w, mtprotoAccountId: a };
  beforeAll(async () => {
    await db.workspace.create({ data: { id: w, name: 'ZZ-review' } });
    await db.user.create({
      data: {
        id: u,
        email: `${u}@example.test`,
        name: 'ZZ',
        passwordHash: 'x',
      },
    });
    await db.telegramUserAccountIntegration.create({
      data: {
        id: a,
        workspaceId: w,
        label: 'ZZ',
        apiId: '1',
        apiHashEncrypted: 'x',
        apiHashIv: 'x',
        apiHashAuthTag: 'x',
      },
    });
    await db.telegramCrmFolder.create({
      data: {
        id: f,
        workspaceId: w,
        mtprotoAccountId: a,
        telegramFolderId: 1,
        name: 'Заливы',
      },
    });
  });
  afterAll(async () => {
    await db.workspace.deleteMany({ where: { id: w } });
    await db.user.deleteMany({ where: { id: u } });
    await db.$disconnect();
  });
  const mk = async (
    name: string,
    conv: any = {},
    contactId: string | null = null,
    member = false,
    username: string | null = null,
  ) => {
    const peer = await db.telegramCrmPeer.create({
      data: { workspaceId: w, telegramUserId: name, contactId, username },
    });
    const c = await db.telegramCrmConversation.create({
      data: {
        workspaceId: w,
        mtprotoAccountId: a,
        telegramCrmPeerId: peer.id,
        telegramDialogId: name,
        contactId,
        ...conv,
      },
    });
    if (member)
      await db.telegramCrmConversationFolder.create({
        data: {
          workspaceId: w,
          mtprotoAccountId: a,
          folderId: f,
          conversationId: c.id,
        },
      });
    return { peer, c };
  };
  const imp = (name: string, folderIds: number[]) =>
    new TelegramCrmDialogBatchWriter(
      db as never,
      new TelegramCrmMessageBatchWriter({ emit: jest.fn() } as never),
    ).store({
      workspaceId: w,
      accountId: a,
      autoContact: { ownerMemberId: null, createdByUserId: u },
      preserveUnread: true,
      dialogs: [
        {
          peer: {
            telegramUserId: name,
            telegramAccessHash: '1',
            username: null,
            firstName: name,
            lastName: null,
            photoUrl: null,
          },
          telegramDialogId: name,
          unreadCount: 0,
          lastMessage: null,
          folderIds,
        } as never,
      ],
      advanceCheckpoint: async () => {},
    });
  const read = (id: string) =>
    db.telegramCrmConversation.findUniqueOrThrow({
      where: { id },
      include: { contact: true },
    });
  const show = async (label: string, id: string) => {
    const r = await read(id);
    const expected: Record<string, string | null | undefined> = {
      'B manual VP': 'VP',
      'B manual removal': null,
      'C exit+link same import': 'LEADS',
      'D before': undefined,
      'D after': 'LEADS',
    };
    expect(r.contact?.manualSalesStatus).toBe(expected[label]);
  };

  it('records and refreshes the bot classification of an existing peer', async () => {
    const { peer } = await mk('bot-classification');
    const writer = new TelegramCrmDialogBatchWriter(
      db as never,
      new TelegramCrmMessageBatchWriter({ emit: jest.fn() } as never),
    );
    const importPeer = (isBot: boolean) =>
      writer.store({
        workspaceId: w,
        accountId: a,
        dialogs: [
          {
            peer: {
              telegramUserId: 'bot-classification',
              telegramAccessHash: '1',
              username: null,
              firstName: 'Bot',
              lastName: null,
              photoUrl: null,
              ...(isBot ? { isBot: true as const } : {}),
            },
            telegramDialogId: 'bot-classification',
            unreadCount: 0,
            lastMessage: null,
          },
        ],
        advanceCheckpoint: async () => {},
      });
    expect(
      (await db.telegramCrmPeer.findUniqueOrThrow({ where: { id: peer.id } }))
        .isBot,
    ).toBeNull();
    await importPeer(true);
    expect(
      (await db.telegramCrmPeer.findUniqueOrThrow({ where: { id: peer.id } }))
        .isBot,
    ).toBe(true);
    await importPeer(false);
    expect(
      (await db.telegramCrmPeer.findUniqueOrThrow({ where: { id: peer.id } }))
        .isBot,
    ).toBe(false);
  });

  it('uses the locked peer classification after concurrent imports', async () => {
    const telegramUserId = randomUUID();
    await db.telegramCrmPeer.create({
      data: {
        workspaceId: w,
        telegramUserId,
        firstName: 'Concurrent',
        isBot: false,
      },
    });
    let updated!: () => void;
    let read!: () => void;
    let release!: () => void;
    const firstUpdated = new Promise<void>((resolve) => {
      updated = resolve;
    });
    const secondRead = new Promise<void>((resolve) => {
      read = resolve;
    });
    const canCommit = new Promise<void>((resolve) => {
      release = resolve;
    });
    const wrapDb = (first: boolean) => ({
      $transaction: (operation: (tx: unknown) => Promise<unknown>) =>
        db.$transaction(
          (tx) => {
            const peer = new Proxy(tx.telegramCrmPeer, {
              get(target, key) {
                if (key !== 'findMany') return Reflect.get(target, key);
                return async (...args: Parameters<typeof target.findMany>) => {
                  const result = await target.findMany(...args);
                  if (!first && args[0]?.select && 'isBot' in args[0].select)
                    read();
                  return result;
                };
              },
            });
            return operation(
              new Proxy(tx, {
                get(target, key) {
                  if (key === 'telegramCrmPeer') return peer;
                  if (first && key === '$executeRaw')
                    return async (
                      ...args: Parameters<typeof target.$executeRaw>
                    ) => {
                      const result = await target.$executeRaw(...args);
                      if (
                        String(args[0]).includes('UPDATE "TelegramCrmPeer"') ||
                        (typeof args[0] === 'object' &&
                          'sql' in args[0] &&
                          String(args[0].sql).includes(
                            'UPDATE "TelegramCrmPeer"',
                          ))
                      ) {
                        updated();
                        await canCommit;
                      }
                      return result;
                    };
                  return Reflect.get(target, key);
                },
              }),
            );
          },
          { timeout: 20000 },
        ),
    });
    const runImport = (first: boolean) =>
      new TelegramCrmDialogBatchWriter(
        wrapDb(first) as never,
        new TelegramCrmMessageBatchWriter({ emit: jest.fn() } as never),
      ).store({
        workspaceId: w,
        accountId: a,
        dialogs: [
          {
            peer: {
              telegramUserId,
              telegramAccessHash: '1',
              username: null,
              firstName: 'Concurrent',
              lastName: null,
              photoUrl: null,
              ...(first ? { isBot: true as const } : {}),
            },
            telegramDialogId: telegramUserId,
            unreadCount: 0,
            lastMessage: null,
          },
        ],
        advanceCheckpoint: async () => {},
      });
    const first = runImport(true);
    try {
      await firstUpdated;
      const second = runImport(false);
      await secondRead;
      release();
      await Promise.all([first, second]);
      expect(
        (
          await db.telegramCrmPeer.findFirstOrThrow({
            where: { workspaceId: w, telegramUserId },
          })
        ).isBot,
      ).toBe(false);
    } finally {
      release();
      await first.catch(() => undefined);
    }
  });

  it('B manual VP / removal on unlinked then import link', async () => {
    const vp = await mk('b1', {
      manualSalesStatus: 'VP',
      salesStatusChangedAt: new Date(),
    });
    await imp('b1', [1]);
    await show('B manual VP', vp.c.id);
    const rm = await mk('b2', {
      manualSalesStatus: null,
      salesStatusChangedAt: new Date(),
    });
    await imp('b2', [1]);
    await show('B manual removal', rm.c.id);
  });
  it('C left folder then import link', async () => {
    const x = await mk('c1', {
      manualSalesStatus: 'LEADS',
      salesStatusChangedAt: new Date(),
      leadsFolderProcessed: true,
    });
    await imp('c1', []);
    await show('C exit+link same import', x.c.id);
  });
  it('D promote onto existing card', async () => {
    await db.telegramAdvertiser.create({
      data: {
        workspaceId: w,
        displayName: 'card',
        telegramUsername: 'zzcardd',
      },
    });
    const x = await mk('d1', {}, null, true, 'zzcardd');
    await reconcileLeadsFolderStatus(db as never, scope, [x.c.id], false);
    await show('D before', x.c.id);
    await new TelegramCrmInboxCommandService(
      db as never,
      { require: async () => ({ workspaceId: w, memberId: null }) } as never,
      { emit: jest.fn() } as never,
    ).promote(u, x.peer.id, { stage: 'NEW' } as never);
    await reconcileLeadsFolderStatus(db as never, scope, [x.c.id], false);
    await show('D after', x.c.id);
  });
  it('A live message vs reconcile', async () => {
    const contact = await db.telegramAdvertiser.create({
      data: { workspaceId: w, displayName: 'live' },
    });
    const x = await mk('a1', {}, contact.id, true);
    const messages = new TelegramCrmMessageBatchWriter({
      emit: jest.fn(),
    } as never);
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const live = db.$transaction(
      async (tx) => {
        // same first lock as excludePurgedCrmHistory inside messages.store
        await tx.$queryRaw`SELECT id FROM "TelegramCrmConversation" WHERE id=${x.c.id} FOR UPDATE`;
        locked();
        for (let i = 0; i < 150; i++) {
          const [r] = await db.$queryRaw<
            any[]
          >`SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND cardinality(pg_blocking_pids(pid))>0) AS b`;
          if (r.b) break;
          await new Promise((r) => setTimeout(r, 20));
        }
        await messages.store(
          tx,
          { workspaceId: w, accountId: a } as never,
          [
            {
              conversation: { id: x.c.id, contactId: contact.id },
              message: {
                telegramUserId: 'a1',
                telegramMessageId: 5,
                direction: 'INBOUND',
                text: 'hi',
                sentAt: new Date(),
                editedAt: null,
                contentMetadata: null,
              },
            } as never,
          ],
          'live',
        );
      },
      { timeout: 15000 },
    );
    await isLocked;
    const out = await Promise.allSettled([
      live,
      reconcileLeadsFolderStatus(db as never, scope, [x.c.id], false),
    ]);
    expect(out.map((o) => o.status)).toEqual(['fulfilled', 'fulfilled']);
  });
  it('folder reconciliation and dialog import do not deadlock', async () => {
    const contact = await db.telegramAdvertiser.create({
      data: { workspaceId: w, displayName: 'folder lock' },
    });
    const x = await mk('folder-lock-inversion', {}, contact.id, true);
    let ready!: () => void;
    let proceed!: () => void;
    let reconcilePid = 0;
    const hasFolderLock = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const continueReconcile = new Promise<void>((resolve) => {
      proceed = resolve;
    });
    const reconcile = db.$transaction(
      async (tx) => {
        const [session] = await tx.$queryRaw<
          Array<{ pid: number }>
        >`SELECT pg_backend_pid() AS pid`;
        reconcilePid = session.pid;
        await acquirePostgresTransactionLock(tx, `crm-folders:${w}:${a}`);
        ready();
        await continueReconcile;
        await tx.$queryRaw`SELECT id FROM "TelegramCrmConversation" WHERE id = ${x.c.id} FOR UPDATE`;
      },
      { timeout: 15000 },
    );
    await hasFolderLock;
    const importing = imp('folder-lock-inversion', [1]);
    let blocked = false;
    try {
      for (let attempt = 0; attempt < 150 && !blocked; attempt++) {
        const [row] = await db.$queryRaw<Array<{ blocked: boolean }>>`
          SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND ${reconcilePid} = ANY(pg_blocking_pids(pid))) AS blocked`;
        blocked = row.blocked;
        if (!blocked) await new Promise((resolve) => setTimeout(resolve, 20));
      }
    } finally {
      proceed();
    }
    const results = await Promise.allSettled([reconcile, importing]);
    expect(blocked).toBe(true);
    expect(results.map((result) => result.status)).toEqual([
      'fulfilled',
      'fulfilled',
    ]);
  });
  it('E reconcile failure after committed import', async () => {
    const contact = await db.telegramAdvertiser.create({
      data: { workspaceId: w, displayName: 'e' },
    });
    const x = await mk('e1', {}, contact.id, true);
    const messages = new TelegramCrmMessageBatchWriter({
      emit: jest.fn(),
    } as never);
    const spies = [
      'emitAfterCommit',
      'invalidateContactReadCache',
      'emitNotificationInvalidationsAfterCommit',
    ].map((m) => jest.spyOn(messages as any, m));
    const hold = db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "TelegramAdvertiser" WHERE id=${contact.id} FOR UPDATE`;
        await new Promise((r) => setTimeout(r, 6500));
      },
      { timeout: 15000 },
    );
    await new Promise((r) => setTimeout(r, 200));
    const checkpoint = jest.fn().mockResolvedValue(undefined);
    const res = await new TelegramCrmDialogBatchWriter(db as never, messages)
      .store({
        workspaceId: w,
        accountId: a,
        preserveUnread: true,
        dialogs: [
          {
            peer: {
              telegramUserId: 'e1',
              telegramAccessHash: '9',
              username: null,
              firstName: 'e',
              lastName: null,
              photoUrl: null,
            },
            telegramDialogId: 'e1',
            unreadCount: 0,
            lastMessage: null,
          } as never,
        ],
        advanceCheckpoint: checkpoint,
      })
      .then(
        () => 'ok',
        (e) => 'threw ' + e.code,
      );
    await hold;
    expect(res).toBe('ok');
    expect((await read(x.c.id)).telegramAccessHash).toBe('9');
    expect(spies.map((s) => s.mock.calls.length)).toEqual([1, 1, 1]);
  });
  it('logs a failed folder reconciliation and persists a retry without failing the import', async () => {
    const record = await mk('ZZ-20185-failure');
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const failure = jest
      .spyOn(folderLeads, 'reconcileLeadsFolderStatus')
      .mockRejectedValueOnce(new Error('synthetic failure'));
    try {
      await imp('ZZ-20185-failure', [1]);
      expect(await read(record.c.id)).toBeDefined();
      expect(warn).toHaveBeenCalled();
      const state = await db.telegramCrmAccountSyncState.findUniqueOrThrow({
        where: { mtprotoAccountId: a, workspaceId: w },
      });
      expect(state.folderRefreshVersion).toBeGreaterThan(
        state.folderReconciledVersion,
      );
    } finally {
      failure.mockRestore();
      warn.mockRestore();
    }
  });
});
