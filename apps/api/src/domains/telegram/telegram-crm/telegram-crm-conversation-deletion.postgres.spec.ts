import { randomUUID } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import type {
  TelegramCrmMtprotoDialog,
  TelegramCrmMtprotoMessage,
} from '@api/telegram/shared/mtproto/telegram-crm-mtproto.types';
import type { PrismaService } from '../../../prisma/prisma.service';
import { TelegramCrmInitialSyncService } from './telegram-crm-initial-sync.service';
import { TelegramCrmRecoveryService } from './telegram-crm-recovery.service';
import { TelegramCrmBatchStoreService } from './telegram-crm-batch-store.service';
import { TelegramCrmConversationDeletion } from './telegram-crm-conversation-deletion.service';
import { TelegramCrmDialogBatchWriter } from './telegram-crm-dialog-batch-writer.service';
import { TelegramCrmMessageBatchWriter } from './telegram-crm-message-batch-writer.service';

jest.mock('../../../config/deployment-config', () => ({
  crmChatRollout: () => ({ actions: true }),
}));

// Explicit opt-in: a disposable local PostgreSQL only (`..._qa_...` or `..._test`); CI provides one.
const database =
  process.env.CRM_DELETE_TEST_DATABASE_URL ??
  process.env.PUBLICATION_TEST_DATABASE_URL;
if (database) {
  const target = new URL(database);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
    !/_qa_|_test$/.test(target.pathname)
  )
    throw new Error('CRM delete tests require a disposable local database');
}

(database ? describe : describe.skip)('removing a CRM chat for good', () => {
  let db: PrismaClient;
  let store: TelegramCrmBatchStoreService;
  let dialogs: TelegramCrmDialogBatchWriter;
  let deletion: TelegramCrmConversationDeletion;
  const workspaceId = randomUUID();
  const accountId = randomUUID();
  const otherAccountId = randomUUID();
  const context = { workspaceId, accountId };
  let nextUser = 7_000_000;
  /** Stops a sync writer right after it has checked the block list. */
  let afterBlockCheck: (() => Promise<void>) | null = null;
  let nextMessage = 100;

  const message = (
    telegramUserId: string,
    text: string,
    sentAt = new Date(),
  ): TelegramCrmMtprotoMessage => ({
    telegramMessageId: (nextMessage += 1),
    telegramUserId,
    direction: 'INBOUND',
    text,
    sentAt,
    editedAt: null,
    contentMetadata: null,
  });
  const dialog = (
    telegramUserId: string,
    lastMessage: TelegramCrmMtprotoMessage | null = message(
      telegramUserId,
      'hello',
    ),
  ): TelegramCrmMtprotoDialog => ({
    peer: {
      telegramUserId,
      telegramAccessHash: '1',
      username: `user${telegramUserId}`,
      firstName: 'Buyer',
      lastName: telegramUserId,
      photoUrl: null,
    },
    telegramDialogId: telegramUserId,
    unreadCount: 1,
    lastMessage,
  });
  const conversation = (telegramUserId: string, account = accountId) =>
    db.telegramCrmConversation.findFirst({
      where: {
        workspaceId,
        mtprotoAccountId: account,
        peer: { telegramUserId },
      },
      include: { messages: { orderBy: { telegramMessageIdNumeric: 'asc' } } },
    });
  const imported = async (telegramUserId = String((nextUser += 1))) => {
    await store.importDialogs({
      ...context,
      dialogs: [dialog(telegramUserId)],
    });
    const row = await conversation(telegramUserId);
    return { telegramUserId, id: row!.id };
  };
  const remove = (id: string) =>
    deletion.execute('user', id, { operationId: randomUUID() });

  beforeAll(async () => {
    db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: database! }),
    });
    await db.workspace.create({
      data: { id: workspaceId, name: 'CRM delete' },
    });
    for (const id of [accountId, otherAccountId])
      await db.telegramUserAccountIntegration.create({
        data: {
          id,
          workspaceId,
          label: 'Sales account',
          apiId: '1',
          apiHashEncrypted: 'x',
          apiHashIv: 'x',
          apiHashAuthTag: 'x',
        },
      });
    const prisma = new Proxy(db, {
      get: (target, key) =>
        key !== '$transaction'
          ? Reflect.get(target, key)
          : (run: (tx: unknown) => unknown, options?: object) =>
              target.$transaction(
                (tx) =>
                  run(
                    new Proxy(tx, {
                      get(inner, field) {
                        const pause = afterBlockCheck;
                        if (field !== 'telegramCrmPeer' || !pause)
                          return Reflect.get(inner, field);
                        afterBlockCheck = null;
                        return {
                          ...inner.telegramCrmPeer,
                          findMany: async (args: never) => {
                            await pause();
                            return inner.telegramCrmPeer.findMany(args);
                          },
                        };
                      },
                    }),
                  ) as Promise<unknown>,
                options,
              ),
    }) as unknown as PrismaService;
    const events = { emit: jest.fn(), observed: false };
    const messages = new TelegramCrmMessageBatchWriter(events as never);
    dialogs = new TelegramCrmDialogBatchWriter(prisma, messages);
    store = new TelegramCrmBatchStoreService(prisma, dialogs, messages);
    const access = {
      conversation: async (_user: string, id: string) => {
        const row = await db.telegramCrmConversation.findFirst({
          where: { id, workspaceId },
          include: { contact: true, peer: true },
        });
        if (!row) throw new NotFoundException('CRM_CONVERSATION_NOT_FOUND');
        return { row };
      },
    };
    const authorization = {
      require: async () => ({ workspaceId, memberId: 'member' }),
      requireOwnOrAny: async () => ({ workspaceId, memberId: 'member' }),
    };
    deletion = new TelegramCrmConversationDeletion(
      prisma,
      access as never,
      authorization as never,
      events as never,
    );
  });
  afterAll(async () => {
    await db.telegramCrmConversation.deleteMany({ where: { workspaceId } });
    await db.workspace.deleteMany({ where: { id: workspaceId } });
    await db.$disconnect();
  });

  it('replays a partially committed difference without duplicate messages and advances the checkpoint', async () => {
    const chat = await imported();
    const oldCheckpoint = { pts: 100, qts: 0, date: 100, seq: 1 };
    const checkpoint = { pts: 400, qts: 0, date: 200, seq: 2 };
    await store.applyUpdates({
      ...context,
      updates: [],
      checkpoint: oldCheckpoint,
    });
    const updates = Array.from({ length: 205 }, () => ({
      type: 'message.new' as const,
      message: message(chat.telegramUserId, 'recovery test'),
    }));
    const apply = jest.spyOn(store, 'applyUpdates');
    const original = apply.getMockImplementation();
    let calls = 0;
    apply.mockImplementation(async (input) => {
      calls += 1;
      if (calls === 2) throw new Error('injected failure');
      return original!.call(store, input);
    });
    const handle = {
      getDifference: jest
        .fn()
        .mockResolvedValue({
          updates,
          peers: [],
          checkpoint,
          final: true,
          tooLong: false,
        }),
    };
    const recovery = new TelegramCrmRecoveryService(db as never, store);
    const input = {
      account: { id: accountId, workspaceId } as never,
      handle: handle as never,
      captureQueue: () => [],
    };
    try {
      await expect(recovery.recover(input)).rejects.toThrow('injected failure');
      const failedState =
        await db.telegramCrmAccountSyncState.findUniqueOrThrow({
          where: { mtprotoAccountId: accountId },
        });
      expect(failedState.incrementalCheckpoint).toBe(
        JSON.stringify(oldCheckpoint),
      );
      await expect(recovery.recover(input)).resolves.toEqual({
        outcome: 'SUCCESS',
        checkpoint,
      });
      const rows = await db.telegramCrmMessage.count({
        where: { conversationId: chat.id },
      });
      expect(rows).toBe(206);
      const current = await db.telegramCrmConversation.findUniqueOrThrow({
        where: { id: chat.id },
        select: { unreadCount: true },
      });
      expect(current.unreadCount).toBe(206);
      const finalState = await db.telegramCrmAccountSyncState.findUniqueOrThrow(
        { where: { mtprotoAccountId: accountId } },
      );
      expect(finalState.incrementalCheckpoint).toBe(JSON.stringify(checkpoint));
    } finally {
      apply.mockRestore();
    }
  });

  it('persists a dialog cursor when the previous cursor is null', async () => {
    await db.telegramCrmAccountSyncState.upsert({ where: { mtprotoAccountId: accountId },
      create: { mtprotoAccountId: accountId, workspaceId, initialImportCursor: null },
      update: { initialImportStatus: 'NOT_STARTED', initialImportCursor: null, recoveryCheckpoint: null } });
    const list = jest.fn().mockResolvedValueOnce({ dialogs: [], scanned: 1, nextCursor: 'page-2', exhausted: false })
      .mockRejectedValueOnce(new Error('interrupted'));
    const service = new TelegramCrmInitialSyncService(db as never,
      { require: jest.fn().mockResolvedValue({ workspaceId, memberId: 'member' }) } as never,
      { withAccountHandle: jest.fn((_w, _a, _p, operation) => operation({ listPrivateDialogs: list })), wakeAccount: jest.fn() } as never,
      { importDialogs: jest.fn().mockResolvedValue({ importedPeers: 0, importedConversations: 0, importedMessages: 0 }) } as never);
    await expect(service.run('user', accountId)).rejects.toThrow('interrupted');
    const state = await db.telegramCrmAccountSyncState.findUniqueOrThrow({ where: { mtprotoAccountId: accountId } });
    expect(state.initialImportCursor).toBe('page-2');
  });

  it('does not let an older sync overwrite a newly marked reimport', async () => {
    await db.telegramCrmAccountSyncState.upsert({ where: { mtprotoAccountId: accountId },
      create: { mtprotoAccountId: accountId, workspaceId },
      update: { initialImportStatus: 'NOT_STARTED', initialImportCursor: null, recoveryCheckpoint: null } });
    const list = jest.fn().mockImplementation(async () => {
      await db.telegramCrmAccountSyncState.update({ where: { mtprotoAccountId: accountId },
        data: { recoveryCheckpoint: 'DIFFERENCE_TOO_LONG:100', initialImportStatus: 'NOT_STARTED', initialImportCursor: null, status: 'FAILED' } });
      return { dialogs: [], scanned: 0, nextCursor: null, exhausted: true };
    });
    const service = new TelegramCrmInitialSyncService(db as never,
      { require: jest.fn().mockResolvedValue({ workspaceId, memberId: 'member' }) } as never,
      { withAccountHandle: jest.fn((_w, _a, _p, operation) => operation({ listPrivateDialogs: list })), wakeAccount: jest.fn() } as never,
      { importDialogs: jest.fn().mockResolvedValue({ importedPeers: 0, importedConversations: 0, importedMessages: 0 }) } as never);
    await service.run('user', accountId);
    const state = await db.telegramCrmAccountSyncState.findUniqueOrThrow({ where: { mtprotoAccountId: accountId } });
    expect(state).toMatchObject({ recoveryCheckpoint: 'DIFFERENCE_TOO_LONG:100', initialImportStatus: 'NOT_STARTED', initialImportCursor: null, status: 'FAILED' });
  });

  it('drops the chat with everything derived, keeps the client and the sale', async () => {
    const chat = await imported();
    const contact = await db.telegramAdvertiser.create({
      data: { workspaceId, displayName: 'Client with a sale' },
    });
    await db.telegramCrmPeer.updateMany({
      where: { workspaceId, telegramUserId: chat.telegramUserId },
      data: { contactId: contact.id },
    });
    await db.telegramCrmConversation.update({
      where: { id: chat.id },
      data: { contactId: contact.id },
    });
    const sale = await db.telegramAdSale.create({
      data: {
        workspaceId,
        advertiserName: contact.displayName,
        settlementCurrency: 'USD',
        advertiserId: contact.id,
      },
    });
    const tag = await db.telegramAdvertiserTag.create({
      data: { workspaceId, name: `tag ${chat.id}` },
    });
    await db.telegramCrmConversationTagAssignment.create({
      data: { conversationId: chat.id, tagId: tag.id, workspaceId },
    });
    await db.telegramCrmChatOperation.create({
      data: {
        workspaceId,
        operationId: randomUUID(),
        actorUserId: 'user',
        conversationId: chat.id,
        mtprotoAccountId: accountId,
        kind: 'TEXT',
        requestFingerprint: 'f',
        request: { text: 'private text' },
      },
    });

    await expect(remove(chat.id)).resolves.toMatchObject({
      status: 'CONFIRMED',
      conversationState: 'IGNORED',
    });

    expect(await conversation(chat.telegramUserId)).toBeNull();
    expect(
      await db.telegramCrmMessage.count({ where: { conversationId: chat.id } }),
    ).toBe(0);
    expect(
      await db.telegramCrmConversationTagAssignment.count({
        where: { conversationId: chat.id },
      }),
    ).toBe(0);
    expect(
      await db.telegramCrmChatOperation.count({
        where: { conversationId: chat.id },
      }),
    ).toBe(0);
    expect(
      await db.telegramAdvertiser.findUnique({ where: { id: contact.id } }),
    ).not.toBeNull();
    expect(
      await db.telegramAdSale.findUnique({ where: { id: sale.id } }),
    ).toMatchObject({ advertiserId: contact.id });
    await expect(deletion.blocked('user')).resolves.toEqual([
      expect.objectContaining({
        title: 'Client with a sale',
        accountName: 'Sales account',
      }),
    ]);
    // A repeated request answers the same, without an error.
    await expect(remove(chat.id)).resolves.toMatchObject({
      status: 'CONFIRMED',
    });
  });

  it('takes nothing in afterwards: first load, live, edited and old messages', async () => {
    const chat = await imported();
    await remove(chat.id);
    const user = chat.telegramUserId;

    await expect(
      store.importDialogs({ ...context, dialogs: [dialog(user)] }),
    ).resolves.toMatchObject({ importedConversations: 0, importedMessages: 0 });
    await expect(
      store.applyUpdates({
        ...context,
        updates: [
          { type: 'message.new', message: message(user, 'new') },
          {
            type: 'message.edited',
            message: { ...message(user, 'edited'), telegramMessageId: 101 },
          },
        ],
      }),
    ).resolves.toEqual({ changed: 0, needsRecovery: false });
    // A history page fetched before the removal lands after it.
    await expect(
      store.importHistory({
        ...context,
        conversation: { id: chat.id, contactId: null },
        messages: [message(user, 'old')],
        nextBeforeTelegramMessageId: null,
        exhausted: true,
      }),
    ).resolves.toEqual({ imported: 0, edited: 0 });
    await expect(
      store.importHistoryBatch({
        ...context,
        histories: [
          {
            conversation: { id: chat.id, contactId: null },
            messages: [message(user, 'old batch')],
            nextBeforeTelegramMessageId: null,
            exhausted: true,
          },
        ],
      }),
    ).resolves.toEqual({ imported: 0, edited: 0 });

    expect(await conversation(user)).toBeNull();
    expect(
      await db.telegramCrmMessage.count({
        where: { workspaceId, conversationId: chat.id },
      }),
    ).toBe(0);
  });

  it('blocks per account: the same person stays in another account', async () => {
    const chat = await imported();
    await remove(chat.id);
    await store.importDialogs({
      workspaceId,
      accountId: otherAccountId,
      dialogs: [dialog(chat.telegramUserId)],
    });
    expect(
      await conversation(chat.telegramUserId, otherAccountId),
    ).not.toBeNull();
    expect(await conversation(chat.telegramUserId)).toBeNull();
  });

  it('a message arriving during the removal does not bring the chat back', async () => {
    // The writer has checked the block list and is about to write the chat.
    const chat = await imported();
    let reached!: () => void;
    let release!: () => void;
    const writerReached = new Promise<void>((resolve) => (reached = resolve));
    const mayWrite = new Promise<void>((resolve) => (release = resolve));
    afterBlockCheck = async () => {
      reached();
      await mayWrite;
    };
    const writing = store.importDialogs({
      ...context,
      dialogs: [dialog(chat.telegramUserId)],
    });
    await writerReached;
    const removing = remove(chat.id);
    await new Promise((resolve) => setTimeout(resolve, 300));
    release();
    await Promise.all([writing, removing]);
    expect(await conversation(chat.telegramUserId)).toBeNull();

    // Both orders, many times: a first load and a live message race the removal.
    for (let round = 0; round < 12; round += 1) {
      const racing = await imported();
      const user = racing.telegramUserId;
      await Promise.all([
        remove(racing.id),
        store.importDialogs({ ...context, dialogs: [dialog(user)] }),
        store.applyUpdates({
          ...context,
          updates: [{ type: 'message.new', message: message(user, 'race') }],
        }),
        store.importHistory({
          ...context,
          conversation: { id: racing.id, contactId: null },
          messages: [message(user, 'race history')],
          nextBeforeTelegramMessageId: null,
          exhausted: true,
        }),
      ]);
      expect(await conversation(user)).toBeNull();
      expect(
        await db.telegramCrmMessage.count({
          where: { conversationId: racing.id },
        }),
      ).toBe(0);
    }
  });

  it('allowed again: new messages come in, old ones stay out', async () => {
    const chat = await imported();
    const user = chat.telegramUserId;
    await remove(chat.id);
    const [blocked] = (await deletion.blocked('user')).filter((row) =>
      row.title.endsWith(user),
    );
    const before = new Date(Date.now() - 60_000);
    await deletion.allow('user', blocked.id);
    await expect(deletion.blocked('user')).resolves.not.toContainEqual(
      expect.objectContaining({ id: blocked.id }),
    );

    // The dialog list still carries the last message from before the removal.
    await store.importDialogs({
      ...context,
      dialogs: [dialog(user, message(user, 'old last message', before))],
    });
    const restored = await conversation(user);
    expect(restored).toMatchObject({ messages: [] });
    await store.importHistory({
      ...context,
      conversation: { id: restored!.id, contactId: restored!.contactId },
      messages: [message(user, 'old history', before)],
      nextBeforeTelegramMessageId: null,
      exhausted: true,
    });
    // Telegram dates have whole seconds: a message of the very second of "allow" stays.
    const sameSecond = new Date(Math.floor(Date.now() / 1000) * 1000);
    await store.applyUpdates({
      ...context,
      updates: [
        { type: 'message.new', message: message(user, 'fresh', sameSecond) },
      ],
    });
    expect((await conversation(user))!.messages.map((row) => row.text)).toEqual(
      ['fresh'],
    );
  });
});
