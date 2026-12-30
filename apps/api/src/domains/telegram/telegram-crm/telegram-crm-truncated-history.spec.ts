import { recoverCrmTruncatedHistory } from './telegram-crm-truncated-history';

describe('CRM truncated-difference history', () => {
  it('retrieves the missing window even when older history was already exhausted', async () => {
    const prisma = {
      telegramCrmConversation: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'conversation',
            contactId: null,
            telegramAccessHash: 'hash',
            peer: { telegramUserId: '42' },
          },
        ]),
      },
    };
    const history = jest
      .fn()
      .mockResolvedValueOnce({
        messages: [{ sentAt: new Date('2026-12-30T12:00:00Z') }],
        nextBeforeTelegramMessageId: 20,
        exhausted: false,
      })
      .mockResolvedValueOnce({
        messages: [{ sentAt: new Date('2026-12-28T12:00:00Z') }],
        nextBeforeTelegramMessageId: 10,
        exhausted: false,
      });
    const store = {
      importHistory: jest.fn().mockResolvedValue({ imported: 1 }),
    };
    const dialogs = [
      { peer: { telegramUserId: '42', telegramAccessHash: 'hash' } },
    ];
    await expect(
      recoverCrmTruncatedHistory({
        prisma: prisma as never,
        store: store as never,
        handle: { getHistory: history } as never,
        workspaceId: 'workspace',
        accountId: 'account',
        dialogs: dialogs as never,
        since: new Date('2026-12-29T12:00:00Z'),
      }),
    ).resolves.toBe(2);
    expect(history).toHaveBeenCalledTimes(2);
    expect(history).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ beforeTelegramMessageId: null }),
    );
    expect(history).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ beforeTelegramMessageId: 20 }),
    );
    expect(store.importHistory).toHaveBeenCalledTimes(2);
    expect(store.importHistory).toHaveBeenCalledWith(
      expect.objectContaining({ preserveHistoryCursor: true }),
    );
  });
  it('resumes a failed chat at its saved page and advances inbound activity', async () => {
    const conversation = {
      id: 'conversation',
      contactId: 'contact',
      telegramAccessHash: 'hash',
      peer: { telegramUserId: '42' },
    };
    const prisma = {
      telegramCrmConversation: {
        findMany: jest.fn().mockResolvedValue([conversation]),
        updateMany: jest.fn(),
      },
      telegramAdvertiser: { updateMany: jest.fn() },
    };
    const sentAt = new Date('2026-12-30T12:00:00Z');
    const history = jest.fn().mockResolvedValue({
      messages: [{ direction: 'INBOUND', sentAt }],
      nextBeforeTelegramMessageId: null,
      exhausted: true,
    });
    const saveProgress = jest.fn();
    await recoverCrmTruncatedHistory({
      prisma: prisma as never,
      store: {
        importHistory: jest.fn().mockResolvedValue({ imported: 1 }),
      } as never,
      handle: { getHistory: history } as never,
      workspaceId: 'workspace',
      accountId: 'account',
      dialogs: [
        { peer: { telegramUserId: '42', telegramAccessHash: 'hash' } },
      ] as never,
      since: new Date('2026-12-29T12:00:00Z'),
      resume: { userId: '42', cursor: 20 },
      saveProgress,
    });
    expect(history).toHaveBeenCalledWith(
      expect.objectContaining({ beforeTelegramMessageId: 20 }),
    );
    expect(prisma.telegramCrmConversation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { lastInboundAt: sentAt } }),
    );
    expect(prisma.telegramAdvertiser.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { lastInboundAt: sentAt } }),
    );
    expect(saveProgress).toHaveBeenCalledWith('42', 'done');
  });
  it('resumes inside a dialog page without reprocessing earlier chats', async () => {
    const conversations = ['43', '42'].map((id) => ({
      id,
      contactId: null,
      telegramAccessHash: 'hash',
      peer: { telegramUserId: id },
    }));
    const history = jest.fn().mockResolvedValue({
      messages: [],
      nextBeforeTelegramMessageId: null,
      exhausted: true,
    });
    const saveProgress = jest.fn();
    await recoverCrmTruncatedHistory({
      prisma: {
        telegramCrmConversation: {
          findMany: jest.fn().mockResolvedValue(conversations),
        },
      } as never,
      store: {
        importHistory: jest.fn().mockResolvedValue({ imported: 0 }),
      } as never,
      handle: { getHistory: history } as never,
      workspaceId: 'w',
      accountId: 'a',
      dialogs: ['42', '43'].map((id) => ({
        peer: { telegramUserId: id, telegramAccessHash: 'hash' },
      })) as never,
      since: new Date(0),
      resume: { userId: '43', cursor: 20 },
      saveProgress,
    });
    expect(history).toHaveBeenCalledTimes(1);
    expect(history).toHaveBeenCalledWith(
      expect.objectContaining({
        telegramUserId: '43',
        beforeTelegramMessageId: 20,
      }),
    );
  });
});
