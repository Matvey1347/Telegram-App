import { TelegramCrmDialogBatchWriter } from './telegram-crm-dialog-batch-writer.service';
jest.mock('./telegram-crm-folder-leads-sync', () => ({
  reconcileLeadsFolderStatus: jest.fn().mockResolvedValue(false),
}));

// The block list is proven on PostgreSQL in telegram-crm-conversation-deletion.postgres.spec.ts.
jest.mock('./telegram-crm-blocked-chats', () => ({
  guardCrmBlockedChats: jest.fn(async () => ({
    blocked: new Set<string>(),
    allowedAt: new Map<string, Date>(),
  })),
}));

const dialog = {
  peer: {
    telegramUserId: '42',
    telegramAccessHash: 'access-hash',
    username: 'alice',
    firstName: 'Alice',
    lastName: null,
    photoUrl: null,
  },
  telegramDialogId: '42',
  unreadCount: 7,
  lastMessage: null,
};

const peerMetadata = {
  telegramUserId: '42',
  username: 'alice',
  firstName: 'Alice',
  lastName: null,
  photoUrl: null,
};
const peer = { id: 'peer-1', telegramUserId: '42', contactId: null };
const conversation = (accountId: string) => ({
  id: `conversation-${accountId}`,
  telegramCrmPeerId: 'peer-1',
  telegramAccessHash: 'access-hash',
  unreadCount: 7,
  contactId: null,
  lastMessageAt: null,
  lastInboundAt: null,
  lastOutboundAt: null,
  contact: null,
});

describe('TelegramCrmDialogBatchWriter', () => {
  it('links a phone-only imported peer to the existing workspace contact by phone', async () => {
    const phoneOnlyDialog = {
      ...dialog,
      peer: {
        ...dialog.peer,
        username: null,
        phone: '+380667828277',
      },
    };
    const tx = {
      telegramAdCrmWorkspaceSettings: {
        findUnique: jest.fn().mockResolvedValue({ importTagIds: [] }),
      },
      telegramCrmPeer: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([
            { ...peerMetadata, username: null, isBot: false },
          ])
          .mockResolvedValueOnce([peer])
          .mockResolvedValueOnce([peer]),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn(),
      },
      telegramAdvertiser: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'contact-existing',
            telegramUsername: null,
            phone: '+380667828277',
          },
        ]),
        createMany: jest.fn(),
      },
      telegramCrmConversation: {
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
        findMany: jest
          .fn()
          .mockResolvedValue([
            { ...conversation('account-1'), contactId: 'contact-existing' },
          ]),
        update: jest.fn(),
      },
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    const messages = {
      store: jest
        .fn()
        .mockResolvedValue({ created: [], edited: 0, inputs: [] }),
      emitAfterCommit: jest.fn(),
      reconcileIncomingNotificationGroups: jest.fn().mockResolvedValue([]),
      invalidateContactReadCache: jest.fn(),
      emitNotificationInvalidationsAfterCommit: jest.fn(),
    };
    const writer = new TelegramCrmDialogBatchWriter(
      {
        $transaction: jest.fn(
          async (operation: (value: typeof tx) => Promise<unknown>) =>
            operation(tx),
        ),
      } as never,
      messages as never,
    );

    await writer.store({
      workspaceId: 'workspace-1',
      accountId: 'account-1',
      dialogs: [phoneOnlyDialog],
      autoContact: { ownerMemberId: 'member-1', createdByUserId: 'user-1' },
      advanceCheckpoint: jest.fn(),
    });

    expect(tx.$executeRaw).toHaveBeenCalledTimes(2);
    expect(tx.telegramAdvertiser.createMany).not.toHaveBeenCalled();
    expect(tx.telegramCrmConversation.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [expect.objectContaining({ contactId: 'contact-existing' })],
      }),
    );
  });

  it('imports the same bot conversation for separate accounts without creating a sales contact', async () => {
    const botDialog = {
      ...dialog,
      peer: { ...dialog.peer, isBot: true as const },
    };
    const tx = {
      telegramAdCrmWorkspaceSettings: {
        findUnique: jest.fn().mockResolvedValue({ importTagIds: [] }),
      },
      telegramCrmPeer: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([{ ...peerMetadata, isBot: true }])
          .mockResolvedValueOnce([peer])
          .mockResolvedValueOnce([peer])
          .mockResolvedValueOnce([{ ...peerMetadata, isBot: true }])
          .mockResolvedValueOnce([{ ...peerMetadata, isBot: true }])
          .mockResolvedValueOnce([peer])
          .mockResolvedValueOnce([peer]),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn(),
      },
      telegramCrmConversation: {
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
        findMany: jest
          .fn()
          .mockResolvedValueOnce([conversation('account-1')])
          .mockResolvedValueOnce([conversation('account-2')]),
        update: jest.fn(),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    const prisma = {
      $transaction: jest.fn(
        async (operation: (value: typeof tx) => Promise<unknown>) =>
          operation(tx),
      ),
    };
    const messages = {
      store: jest
        .fn()
        .mockResolvedValue({ created: [], edited: 0, inputs: [] }),
      emitAfterCommit: jest.fn(),
      reconcileIncomingNotificationGroups: jest.fn().mockResolvedValue([]),
      invalidateContactReadCache: jest.fn(),
      emitNotificationInvalidationsAfterCommit: jest.fn(),
    };
    const writer = new TelegramCrmDialogBatchWriter(
      prisma as never,
      messages as never,
    );
    const advanceCheckpoint = jest.fn();

    await writer.store({
      workspaceId: 'workspace-1',
      accountId: 'account-1',
      dialogs: [botDialog],
      autoContact: { ownerMemberId: 'member-1', createdByUserId: 'user-1' },
      advanceCheckpoint,
    });
    await writer.store({
      workspaceId: 'workspace-1',
      accountId: 'account-2',
      dialogs: [botDialog],
      autoContact: { ownerMemberId: 'member-1', createdByUserId: 'user-1' },
      advanceCheckpoint,
    });

    expect(tx.telegramCrmPeer.createMany).toHaveBeenCalledTimes(1);
    expect(tx.telegramCrmPeer.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [
          expect.objectContaining({
            workspaceId: 'workspace-1',
            telegramUserId: '42',
            isBot: true,
          }),
        ],
      }),
    );
    expect(tx.telegramCrmConversation.createMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        data: [
          expect.objectContaining({
            telegramCrmPeerId: 'peer-1',
            contactId: null,
            mtprotoAccountId: 'account-1',
            unreadCount: 7,
            readState: 'UNREAD',
          }),
        ],
      }),
    );
    expect(tx.telegramCrmConversation.createMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        data: [
          expect.objectContaining({
            telegramCrmPeerId: 'peer-1',
            contactId: null,
            mtprotoAccountId: 'account-2',
            unreadCount: 7,
            readState: 'UNREAD',
          }),
        ],
      }),
    );
    expect(tx.telegramCrmConversation.update).not.toHaveBeenCalled();
    expect(messages.store).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ workspaceId: 'workspace-1' }),
      [],
      'snapshot',
    );
  });
});
