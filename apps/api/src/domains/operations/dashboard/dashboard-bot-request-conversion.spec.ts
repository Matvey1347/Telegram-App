import { readBotRequestConversion } from './dashboard-bot-request-conversion';

const link = (id: string, requestedCount: number) => ({
  id, joinedCount: 0, requestedCount, memberLimit: null,
  joinedObserved: true, requestedObserved: true,
  joinedObservedAt: new Date(), requestedObservedAt: new Date(), lastSyncedAt: new Date(),
});
const prismaWith = (rows: unknown[]) =>
  ({ adCampaign: { findMany: jest.fn().mockResolvedValue(rows) } }) as never;

describe('readBotRequestConversion', () => {
  it('divides observed requests by source post views across period campaigns', async () => {
    const result = await readBotRequestConversion(
      prismaWith([
        { sourcePostViews: 1000, startedAt: null, placementDate: null, inviteLinks: [link('a', 30), link('b', 20)], inviteLinkWindows: [] },
        { sourcePostViews: 1000, startedAt: null, placementDate: null, inviteLinks: [link('c', 50)], inviteLinkWindows: [] },
        { sourcePostViews: null, startedAt: null, placementDate: null, inviteLinks: [link('d', 99)], inviteLinkWindows: [] },
      ]),
      'ws', new Date('2026-12-01'), new Date('2026-12-31'),
    );
    expect(result).toEqual({ views: 2000, requests: 100, conversion: 0.05 });
  });

  it('reports no data for a period without campaigns', async () => {
    expect(await readBotRequestConversion(prismaWith([]), 'ws', new Date(), new Date()))
      .toEqual({ views: null, requests: null, conversion: null });
  });
});
