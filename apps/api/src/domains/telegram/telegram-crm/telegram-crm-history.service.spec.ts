import { TelegramCrmHistoryService } from './telegram-crm-history.service';

const conversation = {
  id: 'conversation-1',
  contactId: null,
  mtprotoAccountId: 'account-fixed',
  telegramAccessHash: 'access-hash',
  historyCursorTelegramMessageId: 700,
  historyExhausted: false,
  peer: { id: 'peer-1', telegramUserId: '42', username: 'alice', photoUrl: null },
  contact: null,
};

describe('TelegramCrmHistoryService', () => {
  it('loads one bounded page through the fixed account and persists the next cursor', async () => {
    const handle = {
      getHistory: jest.fn().mockResolvedValue({
        messages: [
          {
            telegramMessageId: 699,
            telegramUserId: '42',
            direction: 'INBOUND',
            text: 'Older',
            sentAt: new Date('2026-08-30T10:00:00.000Z'),
            editedAt: null,
            contentMetadata: null,
          },
        ],
        nextBeforeTelegramMessageId: 699,
        exhausted: false,
      }),
    };
    const runtime = {
      withAccountHandle: jest.fn(
        async (
          _workspaceId: string,
          _accountId: string,
          _purpose: string,
          operation: (value: typeof handle) => Promise<unknown>,
        ) => operation(handle),
      ),
    };
    const batchStore = {
      importHistory: jest.fn().mockResolvedValue({ imported: 1 }),
    };
    const service = new TelegramCrmHistoryService(
      {
        telegramCrmConversation: {
          findFirst: jest.fn().mockResolvedValue(conversation),
        },
      } as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
        requireOwnOrAny: jest.fn(),
      } as never,
      runtime as never,
      batchStore as never,
    );

    await expect(
      service.import('user-1', 'conversation-1', {}),
    ).resolves.toEqual({
      conversationId: 'conversation-1',
      imported: 1,
      scanned: 1,
      nextBeforeTelegramMessageId: 699,
      exhausted: false,
    });
    expect(runtime.withAccountHandle).toHaveBeenCalledWith(
      'workspace-1',
      'account-fixed',
      'sync',
      expect.any(Function),
    );
    expect(handle.getHistory).toHaveBeenCalledWith({
      telegramUserId: '42',
      telegramAccessHash: 'access-hash',
      beforeTelegramMessageId: 700,
      limit: 50,
      includeForwardAvatars: true,
    });
    expect(batchStore.importHistory).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: 'account-fixed',
        nextBeforeTelegramMessageId: 699,
        exhausted: false,
      }),
    );
  });

  it.each([0, 1])('returns a repaired avatar only if the workspace photo write succeeds (%d)', async (count) => {
    const peerPhotoUrl = 'data:image/webp;base64,photo';
    const updateMany = jest.fn().mockResolvedValue({ count });
    const handle = { getHistory: jest.fn().mockResolvedValue({ messages: [], exhausted: true, peerPhotoUrl }) };
    const service = new TelegramCrmHistoryService(
      {
        telegramCrmConversation: { findFirst: jest.fn().mockResolvedValue(conversation) },
        telegramCrmPeer: { updateMany },
      } as never,
      { require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }), requireOwnOrAny: jest.fn() } as never,
      { withAccountHandle: (_w: string, _a: string, _p: string, operation: (value: typeof handle) => unknown) => operation(handle) } as never,
      { importHistory: jest.fn().mockResolvedValue({ imported: 0 }) } as never,
    );

    const result = await service.import('user-1', conversation.id, { recent: true });

    expect(handle.getHistory).toHaveBeenCalledWith(expect.objectContaining({ includePeerPhoto: true }));
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'peer-1', workspaceId: 'workspace-1', photoUrl: null },
      data: { photoUrl: peerPhotoUrl },
    });
    expect(result.peerAvatar).toEqual(count ? { type: 'image', id: 'peer-1', url: peerPhotoUrl } : undefined);
  });

  it('does no Telegram or database write after history is exhausted', async () => {
    const runtime = { withAccountHandle: jest.fn() };
    const batchStore = { importHistory: jest.fn() };
    const service = new TelegramCrmHistoryService(
      {
        telegramCrmConversation: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ ...conversation, historyExhausted: true }),
        },
      } as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
        requireOwnOrAny: jest.fn(),
      } as never,
      runtime as never,
      batchStore as never,
    );

    await expect(
      service.import('user-1', 'conversation-1', {}),
    ).resolves.toEqual({
      conversationId: 'conversation-1',
      imported: 0,
      scanned: 0,
      nextBeforeTelegramMessageId: null,
      exhausted: true,
    });
    expect(runtime.withAccountHandle).not.toHaveBeenCalled();
    expect(batchStore.importHistory).not.toHaveBeenCalled();
  });
  it('honors an explicit older cursor even when legacy history is marked exhausted', async () => {
    const handle = {
      getHistory: jest.fn().mockResolvedValue({
        messages: [],
        nextBeforeTelegramMessageId: 399,
        exhausted: false,
      }),
    };
    const store = {
      importHistory: jest.fn().mockResolvedValue({ imported: 0 }),
    };
    const service = new TelegramCrmHistoryService(
      {
        telegramCrmConversation: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ ...conversation, historyExhausted: true }),
        },
      } as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
        requireOwnOrAny: jest.fn(),
      } as never,
      {
        withAccountHandle: jest.fn(
          async (
            _w: string,
            _a: string,
            _p: string,
            operation: (value: typeof handle) => Promise<unknown>,
          ) => operation(handle),
        ),
      } as never,
      store as never,
    );
    expect(
      await service.import('user-1', conversation.id, {
        beforeTelegramMessageId: 450,
      }),
    ).toMatchObject({ nextBeforeTelegramMessageId: 399, exhausted: false });
    expect(handle.getHistory).toHaveBeenCalledWith(
      expect.objectContaining({ beforeTelegramMessageId: 450 }),
    );
    expect(store.importHistory).toHaveBeenCalledWith(
      expect.not.objectContaining({ preserveHistoryCursor: true }),
    );
  });
  it('refreshes the latest page even after older history is exhausted without moving its cursor', async () => {
    const handle = {
      getHistory: jest.fn().mockResolvedValue({
        messages: [],
        nextBeforeTelegramMessageId: 900,
        exhausted: false,
      }),
    };
    const store = {
      importHistory: jest.fn().mockResolvedValue({ imported: 0 }),
    };
    const service = new TelegramCrmHistoryService(
      {
        telegramCrmConversation: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ ...conversation, historyExhausted: true }),
        },
      } as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
        requireOwnOrAny: jest.fn(),
      } as never,
      {
        withAccountHandle: jest.fn(
          async (
            _w: string,
            _a: string,
            _p: string,
            operation: (value: typeof handle) => Promise<unknown>,
          ) => operation(handle),
        ),
      } as never,
      store as never,
    );
    await service.import('user-1', conversation.id, {
      recent: true,
      limit: 100,
    });
    expect(handle.getHistory).toHaveBeenCalledWith(
      expect.objectContaining({ beforeTelegramMessageId: null, limit: 100 }),
    );
    await service.import('user-1', conversation.id, {
      recent: true,
      beforeTelegramMessageId: 500,
      limit: 100,
    });
    expect(handle.getHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ beforeTelegramMessageId: 500, limit: 100 }),
    );
    expect(store.importHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ preserveHistoryCursor: true }),
    );
  });
});
