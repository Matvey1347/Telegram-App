import { repairCrmUnreadAfterRecovery } from './telegram-crm-unread-recovery';

const account = { id: 'operator-account', workspaceId: 'workspace' };

function setup() {
  const row = {
    id: 'chat', unreadCount: 2, lastReadInboxTelegramMessageId: 10,
    telegramAccessHash: '4567', telegramCrmPeerId: 'peer', contactId: 'client',
    contact: { ownerMemberId: 'owner' }, peer: { telegramUserId: '1234' },
  };
  const transaction = {
    $queryRaw: jest.fn(),
    telegramCrmConversation: {
      findFirst: jest.fn().mockResolvedValue(row),
      updateMany: jest.fn(),
    },
    telegramCrmMessage: {
      count: jest.fn().mockResolvedValue(1),
      updateMany: jest.fn(),
    },
  };
  const prisma = {
    telegramCrmConversation: { findMany: jest.fn().mockResolvedValue([row]) },
    $transaction: jest.fn((cb: (tx: typeof transaction) => unknown) => cb(transaction)),
  };
  const emitReadsAfterCommit = jest.fn();
  const publisher = { emitReadsAfterCommit };
  const actions = { getReadStates: jest.fn().mockResolvedValue(new Map([
    ['1234', { pts: 50, readInboxMaxId: 20, topMessageId: 20, unreadCount: 0 }],
  ])) };
  return {
    repair: (isCurrent = () => true, conversationId?: string) =>
      repairCrmUnreadAfterRecovery(prisma as never, publisher, account, actions as never, isCurrent, conversationId),
    prisma, transaction, actions, emitReadsAfterCommit,
  };
}

describe('CRM unread recovery', () => {
  it('corrects stale unread state and preserves newly arrived messages after the remote snapshot', async () => {
    const test = setup();
    await test.repair();
    expect(test.prisma.telegramCrmConversation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({
        workspaceId: account.workspaceId, mtprotoAccountId: account.id, unreadCount: { gt: 0 },
      }), take: 100 }),
    );
    expect(test.actions.getReadStates).toHaveBeenCalledTimes(1);
    expect(test.transaction.telegramCrmConversation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ unreadCount: 1, lastReadInboxTelegramMessageId: 20 }) }),
    );
    expect(test.emitReadsAfterCommit).toHaveBeenCalledWith(account.workspaceId, [expect.objectContaining({
      conversationId: 'chat', unreadCount: 1, unreadChanged: true,
    })]);
  });

  it('bounds the repair to one opened conversation and reads the snapshot without marking Telegram messages read', async () => {
    const test = setup();
    test.transaction.telegramCrmMessage.count.mockResolvedValueOnce(0);
    await test.repair(() => true, 'chat');
    expect(test.prisma.telegramCrmConversation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({
        id: 'chat', workspaceId: account.workspaceId, mtprotoAccountId: account.id,
      }), take: 1 }),
    );
    expect(test.emitReadsAfterCommit).toHaveBeenCalledWith(account.workspaceId, [
      expect.objectContaining({ conversationId: 'chat', unreadCount: 0 }),
    ]);
  });

  it('keeps the local counters when Telegram omits a dialog or the connection changes', async () => {
    const test = setup();
    test.actions.getReadStates.mockResolvedValueOnce(new Map());
    await test.repair();
    expect(test.prisma.$transaction).not.toHaveBeenCalled();
    await test.repair(() => false);
    expect(test.actions.getReadStates).toHaveBeenCalledTimes(1);
    expect(test.emitReadsAfterCommit).not.toHaveBeenCalled();
  });
});
