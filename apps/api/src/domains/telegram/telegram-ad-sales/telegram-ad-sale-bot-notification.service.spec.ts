import { nexeloqIconHtml } from '@telegram-system/shared';
import { TelegramAdSaleBotNotificationService } from './telegram-ad-sale-bot-notification.service';
import { TelegramBotApiError } from '@api/telegram/shared/bot/telegram-bot-api.types';

const sale = {
  title: 'Тестова угода',
  scheduledBotConfirmationSentAt: null,
  workspace: { timezone: 'Europe/Kyiv' },
  placements: [
    {
      status: 'SCHEDULED',
      scheduledAt: new Date('2026-10-01T10:00:00.000Z'),
      topDurationMinutesSnapshot: 120,
      feedDurationHoursSnapshot: 48,
      deleteAfterHoursSnapshot: 48,
      isPermanentSnapshot: false,
      plannedDeleteAt: new Date('2026-10-03T10:00:00.000Z'),
      telegramChannelId: 'test-channel',
      managedPost: {
        telegramChannelId: 'test-channel',
        status: 'SCHEDULED',
        title: 'Перевірка публікації',
        telegramMessageUrls: [],
      },
      telegramChannel: {
        id: 'test-channel',
        title: '💝 Test 💝',
        presentationIcon: { id: 'icon', type: 'emoji' as const, emoji: '🧪' },
        publicInviteLink: { url: 'https://t.me/test_channel' },
        defaultInviteLink: null,
      },
    },
  ],
};

describe('TelegramAdSaleBotNotificationService', () => {
  it('releases the claim if a connection could not be established', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const service = new TelegramAdSaleBotNotificationService(
      { telegramAdSale: { findFirst: jest.fn().mockResolvedValue(sale), updateMany } } as never,
      { resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1') } as never,
      { sendToWorkspaceUser: jest.fn().mockRejectedValue(new Error('connection failed', { cause: { code: 'ENOTFOUND' } })) } as never,
    );
    await expect(service.sendScheduledOnce('user-1', 'sale-1')).rejects.toThrow('connection failed');
    expect(updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: { scheduledBotConfirmationSentAt: null } }));
  });
  it('keeps the claim when the Telegram outcome is unknown', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const service = new TelegramAdSaleBotNotificationService(
      { telegramAdSale: { findFirst: jest.fn().mockResolvedValue(sale), updateMany } } as never,
      { resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1') } as never,
      { sendToWorkspaceUser: jest.fn().mockRejectedValue(new Error('timeout')) } as never,
    );
    await expect(service.sendScheduledOnce('user-1', 'sale-1')).rejects.toThrow('timeout');
    expect(updateMany).toHaveBeenCalledTimes(1);
  });
  it('releases the claim after a definite Telegram rejection', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const service = new TelegramAdSaleBotNotificationService(
      { telegramAdSale: { findFirst: jest.fn().mockResolvedValue(sale), updateMany } } as never,
      { resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1') } as never,
      { sendToWorkspaceUser: jest.fn().mockRejectedValue(new TelegramBotApiError('rejected', 'PERMANENT', { explicitRejected: true, errorCode: 400 })) } as never,
    );
    await expect(service.sendScheduledOnce('user-1', 'sale-1')).rejects.toThrow('rejected');
    expect(updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: { scheduledBotConfirmationSentAt: null } }));
  });
  it('does not send duplicate confirmations when scheduling finishes concurrently', async () => {
    let claimed = false;
    const prisma = { telegramAdSale: {
      findFirst: jest.fn().mockResolvedValue(sale),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockImplementation(() => {
        const count = claimed ? 0 : 1;
        claimed = true;
        return Promise.resolve({ count });
      }),
    } };
    const notifications = { sendToWorkspaceUser: jest.fn().mockResolvedValue({ status: 'SENT' }) };
    const service = new TelegramAdSaleBotNotificationService(
      prisma as never,
      { resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1') } as never,
      notifications as never,
    );
    await Promise.all([
      service.sendScheduledOnce('user-1', 'sale-1'),
      service.sendScheduledOnce('user-1', 'sale-1'),
    ]);
    expect(notifications.sendToWorkspaceUser).toHaveBeenCalledTimes(1);
  });

  it('sends the scheduled confirmation once after every deal placement is scheduled', async () => {
    const prisma = {
      telegramAdSale: {
        findFirst: jest.fn().mockResolvedValue(sale),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const notifications = {
      sendToWorkspaceUser: jest.fn().mockResolvedValue({ status: 'SENT' }),
    };
    const service = new TelegramAdSaleBotNotificationService(
      prisma as never,
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
      notifications as never,
    );

    await service.sendScheduledOnce('user-1', 'sale-1');

    expect(notifications.sendToWorkspaceUser).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: 'workspace-1',
        userId: 'user-1',
        parseMode: 'HTML',
        text: expect.stringContaining(
          `${nexeloqIconHtml('days')} <b>Заплановано в каналах:`,
        ),
      }),
    );
    const text = notifications.sendToWorkspaceUser.mock.calls[0][0].text;
    expect(text).toContain(
      '🧪 <a href="https://t.me/test_channel"><b>Test</b></a>',
    );
    expect(text).toContain('Формат — <b>Автовидалення через 48 годин</b>');
    expect(text).toContain(
      `${nexeloqIconHtml('schedule')} Дата — <b>01.10</b>; ${nexeloqIconHtml('clock')} Час — <b>13:00</b>\n${nexeloqIconHtml('trash')} Формат — <b>Автовидалення через 48 годин</b>`,
    );
    expect(prisma.telegramAdSale.updateMany).toHaveBeenCalledWith({
      where: { id: 'sale-1', workspaceId: 'workspace-1', scheduledBotConfirmationSentAt: null },
      data: { scheduledBotConfirmationSentAt: expect.any(Date) },
    });
  });

  it('sends a channel confirmation for a published placement without a managed post', async () => {
    const telegramAdSale = {
      findUnique: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1', createdByUserId: 'user-1' }),
      findFirst: jest.fn().mockResolvedValue({
        ...sale,
        placements: [{ ...sale.placements[0], status: 'PUBLISHED', managedPost: null }],
      }),
      update: jest.fn(),
    };
    const sendToWorkspaceUser = jest.fn().mockResolvedValue({ status: 'SENT' });
    const service = new TelegramAdSaleBotNotificationService(
      { telegramAdSale } as never, {} as never, { sendToWorkspaceUser } as never,
    );

    await service.sendPublishedOnce('sale-1');

    const text = sendToWorkspaceUser.mock.calls[0][0].text;
    expect(text).toContain('Пост «Тестова угода»:');
    expect(text).toContain('Опубліковано в каналах:');
    expect(text).toContain('<a href="https://t.me/test_channel"><b>Test</b></a>');
    expect(text).not.toContain('Час —');
    expect(text).not.toContain('>Пост</a>');
  });

  it('sends published links only when every deal placement has been published', async () => {
    const prisma = {
      telegramAdSale: {
        findUnique: jest.fn().mockResolvedValue({
          workspaceId: 'workspace-1',
          createdByUserId: 'user-1',
          publishedBotConfirmationSentAt: null,
        }),
        findFirst: jest.fn().mockResolvedValue({
          ...sale,
          placements: sale.placements.map((placement) => ({
            ...placement,
            status: 'PUBLISHED',
            managedPost: {
              ...placement.managedPost,
              status: 'PUBLISHED',
              publishedAt: new Date('2026-10-01T10:00:00.000Z'),
              telegramMessageUrls: ['https://t.me/test_channel/42'],
            },
          })),
        }),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const notifications = {
      sendToWorkspaceUser: jest.fn().mockResolvedValue({ status: 'SENT' }),
    };
    const service = new TelegramAdSaleBotNotificationService(
      prisma as never,
      {} as never,
      notifications as never,
    );

    await service.sendPublishedOnce('sale-1');

    const text = notifications.sendToWorkspaceUser.mock.calls[0][0].text;
    expect(text).toContain(
      `${nexeloqIconHtml('successful')} <b>Опубліковано в каналах:`,
    );
    expect(text).toContain('https://t.me/test_channel/42');
    expect(text).toContain('— <a href="https://t.me/test_channel/42">Пост</a>');
    expect(text).toContain(
      `${nexeloqIconHtml('schedule')} Дата — <b>01.10</b>; ${nexeloqIconHtml('clock')} Час — <b>13:00</b>\n${nexeloqIconHtml('trash')} Формат — <b>Автовидалення через 48 годин</b>`,
    );
    expect(prisma.telegramAdSale.update).toHaveBeenCalledWith({
      where: { id: 'sale-1' },
      data: { publishedBotConfirmationSentAt: expect.any(Date) },
    });
  });

  it('shows the explicit no-auto-delete deal format in its confirmation', async () => {
    const permanentSale = {
      ...sale,
      placements: sale.placements.map((placement) => ({
        ...placement,
        topDurationMinutesSnapshot: 60,
        feedDurationHoursSnapshot: null,
        deleteAfterHoursSnapshot: null,
        isPermanentSnapshot: true,
        plannedDeleteAt: null,
      })),
    };
    const notifications = {
      sendToWorkspaceUser: jest.fn().mockResolvedValue({ status: 'SENT' }),
    };
    const service = new TelegramAdSaleBotNotificationService(
      {
        telegramAdSale: {
          findFirst: jest.fn().mockResolvedValue(permanentSale),
          update: jest.fn().mockResolvedValue({}),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
      } as never,
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
      notifications as never,
    );

    await service.sendScheduledOnce('user-1', 'sale-1');

    expect(notifications.sendToWorkspaceUser.mock.calls[0][0].text).toContain(
      'Формат — <b>Без автовидалення</b>',
    );
  });

  it('does not announce publication while even one placement remains scheduled', async () => {
    const prisma = {
      telegramAdSale: {
        findUnique: jest.fn().mockResolvedValue({
          workspaceId: 'workspace-1',
          createdByUserId: 'user-1',
          publishedBotConfirmationSentAt: null,
        }),
        findFirst: jest.fn().mockResolvedValue(sale),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const notifications = { sendToWorkspaceUser: jest.fn() };
    const service = new TelegramAdSaleBotNotificationService(
      prisma as never,
      {} as never,
      notifications as never,
    );

    await service.sendPublishedOnce('sale-1');

    expect(notifications.sendToWorkspaceUser).not.toHaveBeenCalled();
    expect(prisma.telegramAdSale.update).not.toHaveBeenCalled();
  });

  it('does not consume a scheduled confirmation while the user has no System Bot connection', async () => {
    const prisma = {
      telegramAdSale: {
        findFirst: jest.fn().mockResolvedValue(sale),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const service = new TelegramAdSaleBotNotificationService(
      prisma as never,
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
      {
        sendToWorkspaceUser: jest
          .fn()
          .mockResolvedValue({ status: 'NOT_CONNECTED' }),
      } as never,
    );

    await service.sendScheduledOnce('user-1', 'sale-1');

    expect(prisma.telegramAdSale.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: { scheduledBotConfirmationSentAt: null } }));
  });
});
