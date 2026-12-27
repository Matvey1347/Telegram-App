import { readChannelRequestPrices } from './dashboard-comparison-campaign-price';

describe('channel request price from campaigns', () => {
  const range = { from: new Date('2026-12-01'), to: new Date('2026-12-10') };
  const link = (id: string, joinedCount: number, requestedCount: number) => ({
    id,
    joinedCount,
    requestedCount,
    joinedObserved: true,
    requestedObserved: true,
  });
  const campaign = (
    id: string,
    telegramChannelId: string,
    priceInPrimaryCurrency: number,
    joinedCount: number,
    inviteLinks: object[] = [],
  ) => ({
    id,
    telegramChannelId,
    priceInPrimaryCurrency,
    joinedCount,
    startedAt: new Date('2026-12-02'),
    placementDate: null,
    inviteLinks,
  });
  const database = (rows: unknown[], windows: { id: string }[] = []) => ({
    adCampaign: { findMany: jest.fn().mockResolvedValue(rows) },
    adCampaignBotInviteLink: { findMany: jest.fn().mockResolvedValue([]) },
    adCampaignInviteLinkWindow: {
      findMany: jest.fn().mockResolvedValue(windows),
    },
    $queryRaw: jest.fn().mockResolvedValue(windows.map(({ id }) => ({ id }))),
  });
  const read = (db: object, channelIds: string[]) =>
    readChannelRequestPrices(db as never, 'w', channelIds, range);

  it('divides period campaign spend by attracted subscribers per channel', async () => {
    const result = await read(
      database([
        campaign('a1', 'a', 30, 10),
        campaign('a2', 'a', 20, 5),
        campaign('b1', 'b', 50, 0),
      ]),
      ['a', 'b', 'c'],
    );
    expect(result.get('a')).toBeCloseTo(3.3333, 4);
    expect(result.get('b')).toBeNull();
    expect(result.get('c')).toBeNull();
  });

  it('counts waiting requests, so a closed channel without joins has a price', async () => {
    const result = await read(
      database([campaign('a1', 'a', 100, 0, [link('l1', 0, 50)])]),
      ['a'],
    );
    expect(result.get('a')).toBe(2);
  });

  it('counts only the window of a reused link, not the stored campaign total', async () => {
    const result = await read(
      database(
        [campaign('a1', 'a', 100, 90, [link('l1', 90, 30)])],
        [
          {
            id: 'w1',
            adCampaignId: 'a1',
            inviteLinkId: 'l1',
            fromDate: null,
            currentRequests: false,
            timezone: 'UTC',
            joinedCount: 15,
            pendingCount: 5,
          } as { id: string },
        ],
      ),
      ['a'],
    );
    expect(result.get('a')).toBe(5);
  });

  it('gives no price while a counter of the channel is unknown', async () => {
    const result = await read(
      database([
        campaign('a1', 'a', 100, 10, [link('l1', 10, 0)]),
        campaign('a2', 'a', 100, 0, [
          { ...link('l2', 0, 0), requestedObserved: false },
        ]),
      ]),
      ['a'],
    );
    expect(result.get('a')).toBeNull();
  });

  it('counts only active and finished campaigns as incurred spend', async () => {
    const db = database([]);
    await read(db, ['a']);
    expect(db.adCampaign.findMany.mock.calls[0][0].where.status).toEqual({
      in: ['active', 'finished'],
    });
  });
});
