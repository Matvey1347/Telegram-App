import { readChannelRequestPrices } from './dashboard-comparison-campaign-price';

describe('channel request price from campaigns', () => {
  const range = { from: new Date('2026-12-01'), to: new Date('2026-12-10') };
  const prisma = (rows: unknown[]) =>
    ({ adCampaign: { findMany: jest.fn().mockResolvedValue(rows) } }) as never;

  it('divides period campaign spend by joined per channel', async () => {
    const result = await readChannelRequestPrices(
      prisma([
        { telegramChannelId: 'a', priceInPrimaryCurrency: 30, joinedCount: 10 },
        { telegramChannelId: 'a', priceInPrimaryCurrency: 20, joinedCount: 5 },
        { telegramChannelId: 'b', priceInPrimaryCurrency: 50, joinedCount: 0 },
      ]),
      'w',
      ['a', 'b', 'c'],
      range,
    );
    expect(result.get('a')).toBeCloseTo(50 / 15);
    expect(result.get('b')).toBeNull();
    expect(result.get('c')).toBeNull();
  });

  it('counts only active and finished campaigns as incurred spend', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await readChannelRequestPrices(
      { adCampaign: { findMany } } as never,
      'w',
      ['a'],
      range,
    );
    expect(findMany.mock.calls[0][0].where.status).toEqual({
      in: ['active', 'finished'],
    });
  });
});
