import { TelegramSystemBotInviteEventsService } from './telegram-system-bot-invite-events.service';
import { invalidateSystemBotAccess } from '@api/telegram/shared/invites/telegram-system-bot-access-generation';

describe('system bot invite webhook events', () => {
  const update = {
    update_id: 1,
    chat_join_request: {
      date: 1_800_000_000,
      from: { id: 8 },
      chat: { id: -1001234567890, type: 'channel' },
      invite_link: { invite_link: 'https://t.me/+known', creator: { id: 42 } },
    },
  };
  it('rejects another creator and an unconnected channel before storing an event', async () => {
    const channel = { findMany: jest.fn().mockResolvedValue([]) };
    const counters = { recordBatch: jest.fn() };
    const service = new TelegramSystemBotInviteEventsService(
      { telegramChannel: channel } as never,
      counters as never,
    );
    await service.handle(update, '99');
    expect(channel.findMany).not.toHaveBeenCalled();
    await service.handle(update, '42');
    expect(channel.findMany).toHaveBeenCalledTimes(1);
    expect(counters.recordBatch).not.toHaveBeenCalled();
  });
  it('records an event for a connected channel', async () => {
    const counters = {
      recordBatch: jest
        .fn()
        .mockImplementation(async (items) => items.map(() => true)),
    };
    const service = new TelegramSystemBotInviteEventsService(
      {
        telegramChannel: {
          findMany: jest
            .fn()
            .mockResolvedValue([{ id: 'channel', workspaceId: 'w' }]),
        },
      } as never,
      counters as never,
    );
    await service.handle(update, '42');
    expect(counters.recordBatch).toHaveBeenCalledWith([
      {
        event: expect.objectContaining({
          botId: '42',
          updateId: '1',
          kind: 'REQUEST',
        }),
        channels: [{ id: 'channel', workspaceId: 'w' }],
      },
    ]);
  });
  it('caches connected channels and refreshes the cache after an access change', async () => {
    const channel = {
      findMany: jest
        .fn()
        .mockResolvedValueOnce([{ id: 'channel', workspaceId: 'w' }])
        .mockResolvedValueOnce([]),
    };
    const counters = {
      recordBatch: jest
        .fn()
        .mockImplementation(async (items) => items.map(() => true)),
    };
    const service = new TelegramSystemBotInviteEventsService(
      { telegramChannel: channel } as never,
      counters as never,
    );
    await service.handle(update, '42');
    await service.handle({ ...update, update_id: 2 }, '42');
    expect(channel.findMany).toHaveBeenCalledTimes(1);
    invalidateSystemBotAccess();
    await service.handle({ ...update, update_id: 3 }, '42');
    expect(channel.findMany).toHaveBeenCalledTimes(2);
    expect(counters.recordBatch).toHaveBeenCalledTimes(2);
  });
  it('limits concurrent database work even for a burst of distinct channels', async () => {
    let release!: (value: Array<{ id: string; workspaceId: string }>) => void;
    const gate = new Promise<Array<{ id: string; workspaceId: string }>>(
      (resolve) => {
        release = resolve;
      },
    );
    const findMany = jest.fn().mockReturnValue(gate);
    const counters = {
      recordBatch: jest
        .fn()
        .mockImplementation(async (items) => items.map(() => true)),
    };
    const service = new TelegramSystemBotInviteEventsService(
      { telegramChannel: { findMany } } as never,
      counters as never,
    );
    const tasks = Array.from({ length: 10 }, (_, index) =>
      service.handle(
        {
          ...update,
          update_id: index + 10,
          chat_join_request: {
            ...update.chat_join_request,
            chat: { id: -1001234567890 - index, type: 'channel' },
          },
        },
        '42',
      ),
    );
    expect(findMany).toHaveBeenCalledTimes(2);
    release([{ id: 'channel', workspaceId: 'w' }]);
    await Promise.all(tasks);
    expect(counters.recordBatch).toHaveBeenCalledTimes(1);
    expect(counters.recordBatch.mock.calls[0][0]).toHaveLength(10);
  });
  it('does not store an event using a channel result invalidated while it was loading', async () => {
    let release!: (value: Array<{ id: string; workspaceId: string }>) => void;
    const gate = new Promise<Array<{ id: string; workspaceId: string }>>(
      (resolve) => {
        release = resolve;
      },
    );
    const counters = { recordBatch: jest.fn() };
    const service = new TelegramSystemBotInviteEventsService(
      {
        telegramChannel: { findMany: jest.fn().mockReturnValue(gate) },
      } as never,
      counters as never,
    );
    const processing = service.handle(update, '42');
    invalidateSystemBotAccess();
    release([{ id: 'channel', workspaceId: 'w' }]);
    await expect(processing).rejects.toThrow('Channel access changed');
    expect(counters.recordBatch).not.toHaveBeenCalled();
  });
});
