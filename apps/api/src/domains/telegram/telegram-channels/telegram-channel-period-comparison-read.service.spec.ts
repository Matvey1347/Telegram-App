import { TelegramChannelPeriodComparisonReadService } from './telegram-channel-period-comparison-read.service';

describe('TelegramChannelPeriodComparisonReadService', () => {
  it('counts an unattributed departure without assigning it to a purchase', async () => {
    const prisma = {
      telegramChannel: { findFirst: jest.fn().mockResolvedValue({ id: 'c1' }) },
      telegramChannelDailyReach: { findMany: jest.fn().mockResolvedValue([]) },
      telegramChannelAudienceSnapshot: { findFirst: jest.fn().mockResolvedValue(null) },
      telegramInviteLinkMember: { findMany: jest.fn().mockResolvedValue([
        { joinedAt: new Date('2026-12-02T00:00:00Z'), leftAt: new Date('2026-12-03T00:00:00Z'), inviteLink: null },
      ]) },
    };
    const service = new TelegramChannelPeriodComparisonReadService(prisma as never, { workspace: jest.fn().mockResolvedValue('w1') } as never);
    const result = await service.compare('u1', 'c1', { dateFrom: '2026-12-01', dateTo: '2026-12-31' }, new Date('2027-01-05T00:00:00Z'));
    expect(result.current.unsubscribed).toBe(1);
    expect(result.current.purchaseJoined).toBe(0);
  });
  it('a single audience snapshot is not a subscribers change', async () => {
    const snapshot = { id: 's1', subscribersCount: 500 };
    const prisma = {
      telegramChannel: { findFirst: jest.fn().mockResolvedValue({ id: 'c1' }) },
      telegramChannelDailyReach: { findMany: jest.fn().mockResolvedValue([]) },
      telegramChannelAudienceSnapshot: {
        findFirst: jest.fn().mockResolvedValue({ ...snapshot }),
      },
      telegramInviteLinkMember: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new TelegramChannelPeriodComparisonReadService(
      prisma as never,
      { workspace: jest.fn().mockResolvedValue('w1') } as never,
    );
    const result = await service.compare('u1', 'c1', {
      dateFrom: '2026-12-01',
      dateTo: '2026-12-31',
    }, new Date('2027-01-05T00:00:00Z'));
    expect(result.current.subscribers.change).toBeNull();
    expect(result.current.naturalChange).toBeNull();
    expect(result.retainable).toBeNull();
    expect(result.previousAvailable).toBe(false);
  });
});
