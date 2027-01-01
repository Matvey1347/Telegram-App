import { TelegramCrmAudienceOfferService } from './telegram-crm-audience-offer.service';

describe('TelegramCrmAudienceOfferService', () => {
  it('uses the pricing windows at the message date and marks current CPM as approximate', async () => {
    const sentAt = new Date('2026-12-01T10:00:00Z');
    const channels = [{ id: 'one', title: 'Перший', currentSubscribersCount: 1000, ownViewsPerPost: 500, internalCpm: 200, adBaseCpm: 400, adBaseCurrency: 'UAH' }];
    const pricing = { windowsForChannels: jest.fn().mockResolvedValue(new Map([['one', { h48: { expectedViews: 1000, postsSampleCount: 3 } }]])) };
    const service = new TelegramCrmAudienceOfferService({ telegramChannel: { findMany: jest.fn().mockResolvedValue(channels) } } as never, pricing as never);
    await expect(service.classify('workspace', 'Перший — 205 грн\nРеклама на 48 годин', sentAt)).resolves.toEqual({ side: 'внут', currentCpm: true, approximateViews: false });
    expect(pricing.windowsForChannels).toHaveBeenCalledWith('workspace', expect.any(Array), sentAt);
  });
  it('uses the nearest available historical view snapshot when the date has no sample', async () => {
    const sentAt = new Date('2025-01-01T10:00:00Z');
    const channels = [{ id: 'one', title: 'Перший', currentSubscribersCount: 1000, ownViewsPerPost: 500, internalCpm: 200, adBaseCpm: 400, adBaseCurrency: 'UAH' }];
    const prisma = { telegramChannel: { findMany: jest.fn().mockResolvedValue(channels) }, $queryRaw: jest.fn().mockResolvedValue([{ channelId: 'one', views: 1000 }]) };
    const pricing = { windowsForChannels: jest.fn().mockResolvedValue(new Map([['one', { h48: { expectedViews: 500, postsSampleCount: 0 } }]])) };
    const service = new TelegramCrmAudienceOfferService(prisma as never, pricing as never);
    await expect(service.classify('workspace', 'Перший — 205 грн\nРеклама на 48 годин', sentAt)).resolves.toEqual({ side: 'внут', currentCpm: true, approximateViews: true });
    expect(prisma.$queryRaw).toHaveBeenCalled();
  });
});
