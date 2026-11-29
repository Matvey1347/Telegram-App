import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { TelegramCrmConversationDeletion } from './telegram-crm-conversation-deletion.service';

jest.mock('../../../config/deployment-config', () => ({
  crmChatRollout: () => ({ actions: true }),
}));

const row = {
  id: 'chat',
  workspaceId: 'workspace',
  mtprotoAccountId: 'account',
  contactId: null,
  contact: null,
};
const peer = { telegramUserId: '42', telegramAccessHash: '12' };
const operationId = 'operation-key';
const receipt = {
  id: 'receipt',
  operationId,
  conversationId: row.id,
  kind: 'DELETE_CONVERSATION',
  actorUserId: 'actor',
  status: 'UNKNOWN',
  request: { operationId, revoke: false, through: 80 },
  createdAt: new Date(),
};
function setup() {
  const actions = {
    getReadStates: jest
      .fn()
      .mockResolvedValue(
        new Map([[peer.telegramUserId, { topMessageId: 80 }]]),
      ),
    deleteHistory: jest.fn().mockResolvedValue(undefined),
    hasHistoryThrough: jest.fn().mockResolvedValue(false),
  };
  const access = {
    conversation: jest.fn().mockResolvedValue({ row }),
    withHandle: jest.fn(
      (
        _user,
        _id,
        _mutate,
        _commercial,
        run: (
          handle: unknown,
          current: typeof row,
          target: typeof peer,
        ) => unknown,
      ) => run({ chatActions: actions }, row, peer),
    ),
  };
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ through: null }]),
    $executeRaw: jest.fn().mockResolvedValue(1),
    telegramCrmMessage: {
      deleteMany: jest.fn(),
      count: jest.fn().mockResolvedValue(0),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    telegramCrmConversation: {
      update: jest.fn().mockResolvedValue({ state: 'IGNORED' }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    operationsNotification: { findMany: jest.fn().mockResolvedValue([]) },
    telegramCrmChatOperation: {
      findUniqueOrThrow: jest.fn().mockResolvedValue(receipt),
      update: jest.fn(),
    },
  };
  const db = {
    $transaction: jest.fn((run: (client: typeof tx) => unknown) => run(tx)),
    telegramCrmChatOperation: { update: jest.fn() },
    telegramCrmMessage: {
      aggregate: jest
        .fn()
        .mockResolvedValue({ _max: { telegramMessageIdNumeric: 70 } }),
    },
  };
  const receipts = {
    claim: jest.fn().mockResolvedValue({ receipt, fresh: true }),
    find: jest.fn().mockResolvedValue(receipt),
    response: jest.fn().mockResolvedValue({ status: 'UNKNOWN' }),
  };
  const operations = {
    failed: jest.fn().mockResolvedValue({ status: 'UNKNOWN' }),
  };
  const events = { emit: jest.fn() };
  const service = new TelegramCrmConversationDeletion(
    db as never,
    access as never,
    receipts as never,
    operations as never,
    events as never,
  );
  return { service, access, db, tx, receipts, actions, operations, events };
}
const partial = (value: Record<string, unknown>): unknown =>
  expect.objectContaining(value);

describe('Telegram CRM conversation deletion', () => {
  it('confirms the bounded Telegram deletion before removing the cached history in the same workspace', async () => {
    const { service, db, tx, actions, events, receipts } = setup();
    const result = await service.execute('actor', row.id, {
      operationId,
      revoke: true,
    });
    expect(receipts.claim).toHaveBeenCalledWith(
      partial({
        targetMessageId: 'history:chat',
        workspaceId: row.workspaceId,
      }),
    );
    expect(actions.deleteHistory).toHaveBeenCalledWith(peer, 80, true);
    expect(db.telegramCrmChatOperation.update).toHaveBeenCalledTimes(2);
    expect(actions.deleteHistory.mock.invocationCallOrder[0]).toBeLessThan(
      db.$transaction.mock.invocationCallOrder[0],
    );
    expect(tx.telegramCrmMessage.deleteMany).toHaveBeenCalledWith({
      where: partial({
        workspaceId: row.workspaceId,
        mtprotoAccountId: row.mtprotoAccountId,
        conversationId: row.id,
        clientIdempotencyKey: null,
      }),
    });
    expect(tx.telegramCrmConversation.update).toHaveBeenCalledWith(
      partial({
        data: partial({
          state: 'IGNORED',
          unreadCount: 0,
          historyDeletedThroughMessageId: 80,
        }),
      }),
    );
    expect(events.emit).toHaveBeenCalledWith(
      partial({
        state: 'IGNORED',
        historyDeleted: true,
        conversationId: row.id,
      }),
    );
    expect(result).toEqual({
      operationId,
      status: 'CONFIRMED',
      conversationId: row.id,
      conversationState: 'IGNORED',
    });
  });

  it('keeps CRM history and avoids a second Telegram mutation on an uncertain result', async () => {
    const { service, tx, actions } = setup();
    actions.deleteHistory.mockRejectedValueOnce(new Error('transport timeout'));
    actions.hasHistoryThrough.mockResolvedValueOnce(true);
    await expect(
      service.execute('actor', row.id, { operationId }),
    ).resolves.toMatchObject({ status: 'UNKNOWN', operationId });
    expect(tx.telegramCrmMessage.deleteMany).not.toHaveBeenCalled();
    await expect(service.status('actor', row.id, operationId)).resolves.toEqual(
      { status: 'UNKNOWN' },
    );
    expect(actions.deleteHistory).toHaveBeenCalledTimes(1);
    expect(tx.telegramCrmMessage.deleteMany).not.toHaveBeenCalled();
    await expect(
      service.status('actor', row.id, operationId),
    ).resolves.toMatchObject({ status: 'CONFIRMED' });
    expect(actions.deleteHistory).toHaveBeenCalledTimes(1);
  });

  it('keeps a concurrent new message and never applies another actor’s receipt', async () => {
    const { service, tx, actions, db } = setup();
    await expect(
      service.status('other-actor', row.id, operationId),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(actions.hasHistoryThrough).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
    tx.telegramCrmMessage.groupBy.mockResolvedValue([
      {
        direction: 'INBOUND',
        _count: { _all: 1 },
        _max: { sentAt: new Date() },
      },
    ]);
    tx.telegramCrmConversation.update.mockResolvedValue({ state: 'ACTIVE' });
    await expect(
      service.execute('actor', row.id, { operationId }),
    ).resolves.toMatchObject({ conversationState: 'ACTIVE' });
    expect(tx.telegramCrmMessage.groupBy).toHaveBeenCalledWith(
      partial({ where: partial({ telegramMessageIdNumeric: { gt: 80 } }) }),
    );
  });

  it('does not claim or invoke deletion without permission', async () => {
    const { service, access, actions, receipts } = setup();
    access.conversation.mockRejectedValue(new ForbiddenException());
    await expect(
      service.execute('actor', row.id, { operationId }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(receipts.claim).not.toHaveBeenCalled();
    expect(actions.deleteHistory).not.toHaveBeenCalled();
  });

  it('checks actual Telegram history when the dialog snapshot is missing', async () => {
    const { service, actions, tx, operations } = setup();
    actions.getReadStates.mockResolvedValue(new Map());
    actions.hasHistoryThrough.mockResolvedValue(true);
    await service.execute('actor', row.id, { operationId });
    expect(actions.hasHistoryThrough).toHaveBeenCalledWith(peer, 2147483647);
    expect(actions.deleteHistory).not.toHaveBeenCalled();
    expect(tx.telegramCrmMessage.deleteMany).not.toHaveBeenCalled();
    expect(operations.failed).toHaveBeenCalled();
  });
});
