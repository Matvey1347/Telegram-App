import { TelegramCrmAudienceOfferService } from './telegram-crm-audience-offer.service';

describe('TelegramCrmAudienceOfferService', () => {
  it('rejects a message that contains both 24-hour and 48-hour formats', async () => {
    const prisma = { telegramChannel: { findMany: jest.fn() } };
    const service = new TelegramCrmAudienceOfferService(
      prisma as never,
      {} as never,
    );
    await expect(
      service.classify(
        'workspace',
        'Реклама 24 години: 200 грн, 48 годин: 300 грн',
        new Date(),
      ),
    ).resolves.toBeNull();
    expect(prisma.telegramChannel.findMany).not.toHaveBeenCalled();
    await expect(
      service.classify(
        'workspace',
        'Реклама 24/48 годин — 200 грн',
        new Date(),
      ),
    ).resolves.toBeNull();
    expect(prisma.telegramChannel.findMany).not.toHaveBeenCalled();
  });
  it('does not include a channel created after the message in an all-channel package', async () => {
    const sentAt = new Date('2025-01-01T10:00:00Z');
    const channels = [
      {
        id: 'old',
        title: 'Перший',
        currentSubscribersCount: 1000,
        ownViewsPerPost: 500,
        internalCpm: 200,
        adBaseCpm: 400,
        adBaseCurrency: 'UAH',
        createdAt: new Date('2024-01-01'),
        archivedAt: null,
        isActive: true,
      },
      {
        id: 'new',
        title: 'Другий',
        currentSubscribersCount: 1000,
        ownViewsPerPost: 500,
        internalCpm: 2000,
        adBaseCpm: 4000,
        adBaseCurrency: 'UAH',
        createdAt: new Date('2026-01-01'),
        archivedAt: null,
        isActive: true,
      },
    ];
    const pricing = {
      windowsForChannels: jest.fn().mockResolvedValue(
        new Map([
          ['old', { h48: { expectedViews: 1000, postsSampleCount: 3 } }],
          ['new', { h48: { expectedViews: 1000, postsSampleCount: 3 } }],
        ]),
      ),
    };
    const service = new TelegramCrmAudienceOfferService(
      {
        telegramChannel: { findMany: jest.fn().mockResolvedValue(channels) },
      } as never,
      pricing as never,
    );
    await expect(
      service.classify(
        'workspace',
        'Реклама у всіх каналах — 205 грн на 48 годин',
        sentAt,
      ),
    ).resolves.toEqual({
      side: 'внут',
      currentCpm: true,
      approximateViews: false,
    });
  });
  it('does not guess package membership when an inactive channel has no history', async () => {
    const sentAt = new Date('2025-01-01T10:00:00Z');
    const channels = [
      {
        id: 'one',
        title: 'Перший',
        currentSubscribersCount: 1000,
        ownViewsPerPost: 500,
        internalCpm: 200,
        adBaseCpm: 400,
        adBaseCurrency: 'UAH',
        createdAt: new Date('2024-01-01'),
        archivedAt: null,
        isActive: true,
      },
      {
        id: 'two',
        title: 'Другий',
        currentSubscribersCount: 1000,
        ownViewsPerPost: 500,
        internalCpm: 200,
        adBaseCpm: 400,
        adBaseCurrency: 'UAH',
        createdAt: new Date('2024-01-01'),
        archivedAt: null,
        isActive: false,
      },
    ];
    const pricing = {
      windowsForChannels: jest
        .fn()
        .mockResolvedValue(
          new Map(
            channels.map((channel) => [
              channel.id,
              { h48: { expectedViews: 1000, postsSampleCount: 3 } },
            ]),
          ),
        ),
    };
    const service = new TelegramCrmAudienceOfferService(
      {
        telegramChannel: { findMany: jest.fn().mockResolvedValue(channels) },
      } as never,
      pricing as never,
    );
    await expect(
      service.classify(
        'workspace',
        'Реклама у всіх каналах — 400 грн на 48 годин',
        sentAt,
      ),
    ).resolves.toBeNull();
  });
  it('uses the pricing windows at the message date and marks current CPM as approximate', async () => {
    const sentAt = new Date('2026-12-01T10:00:00Z');
    const channels = [
      {
        id: 'one',
        title: 'Перший',
        currentSubscribersCount: 1000,
        ownViewsPerPost: 500,
        internalCpm: 200,
        adBaseCpm: 400,
        adBaseCurrency: 'UAH',
      },
    ];
    const pricing = {
      windowsForChannels: jest
        .fn()
        .mockResolvedValue(
          new Map([
            ['one', { h48: { expectedViews: 1000, postsSampleCount: 3 } }],
          ]),
        ),
    };
    const service = new TelegramCrmAudienceOfferService(
      {
        telegramChannel: { findMany: jest.fn().mockResolvedValue(channels) },
      } as never,
      pricing as never,
    );
    await expect(
      service.classify(
        'workspace',
        'Перший — 205 грн\nРеклама на 48 годин',
        sentAt,
      ),
    ).resolves.toEqual({
      side: 'внут',
      currentCpm: true,
      approximateViews: false,
    });
    expect(pricing.windowsForChannels).toHaveBeenCalledWith(
      'workspace',
      expect.any(Array),
      sentAt,
    );
  });
  it('uses the nearest available historical view snapshot when the date has no sample', async () => {
    const sentAt = new Date('2025-01-01T10:00:00Z');
    const channels = [
      {
        id: 'one',
        title: 'Перший',
        currentSubscribersCount: 1000,
        ownViewsPerPost: 500,
        internalCpm: 200,
        adBaseCpm: 400,
        adBaseCurrency: 'UAH',
      },
    ];
    const prisma = {
      telegramChannel: { findMany: jest.fn().mockResolvedValue(channels) },
      $queryRaw: jest
        .fn()
        .mockResolvedValue([{ channelId: 'one', views: 1000 }]),
    };
    const pricing = {
      windowsForChannels: jest
        .fn()
        .mockResolvedValue(
          new Map([
            ['one', { h48: { expectedViews: 500, postsSampleCount: 0 } }],
          ]),
        ),
    };
    const service = new TelegramCrmAudienceOfferService(
      prisma as never,
      pricing as never,
    );
    await expect(
      service.classify(
        'workspace',
        'Перший — 205 грн\nРеклама на 48 годин',
        sentAt,
      ),
    ).resolves.toEqual({
      side: 'внут',
      currentCpm: true,
      approximateViews: true,
    });
    expect(prisma.$queryRaw).toHaveBeenCalled();
  });
});
