import { loadCampaignListHistorySummaries } from './ad-campaign-list-history-summary';

describe('loadCampaignListHistorySummaries', () => {
  it('loads all campaign peaks in one query and includes pending requests', async () => {
    const queryRaw = jest.fn().mockResolvedValue([
      {
        adCampaignId: 'campaign-1',
        peakJoinedCount: BigInt(100),
        peakRequestedCount: BigInt(15),
        peakTotalAttributed: BigInt(115),
      },
    ]);

    const result = await loadCampaignListHistorySummaries(
      { $queryRaw: queryRaw } as never,
      'workspace-1',
      [
        {
          id: 'campaign-1',
          inviteLinks: [
            { id: 'current-link-1', joinedCount: 80, memberLimit: null, requestedCount: 10 },
            { id: 'current-link-2', joinedCount: 5, memberLimit: null, requestedCount: 0 },
          ],
        },
      ],
    );

    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(queryRaw.mock.calls[0][0].values).toEqual(
      expect.arrayContaining([
        'campaign-1',
        'current-link-1',
        'campaign-1',
        'current-link-2',
      ]),
    );
    expect(result.get('campaign-1')).toMatchObject({
      currentJoinedCount: 85,
      currentRequestedCount: 10,
      currentTotalAttributed: 95,
      peakTotalAttributed: 115,
      drawdownFromPeak: 20,
      drawdownPercent: 17.391304347826086,
      inviteLinksCount: 2,
    });
  });

  it('does not query history when the page has no invite links', async () => {
    const queryRaw = jest.fn();

    const result = await loadCampaignListHistorySummaries(
      { $queryRaw: queryRaw } as never,
      'workspace-1',
      [{ id: 'campaign-1', inviteLinks: [] }],
    );

    expect(result.size).toBe(0);
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('limits campaign peaks to links that are currently assigned', async () => {
    const queryRaw = jest.fn().mockResolvedValue([
      {
        adCampaignId: 'campaign-1',
        peakJoinedCount: BigInt(30),
        peakRequestedCount: BigInt(0),
        peakTotalAttributed: BigInt(30),
      },
    ]);

    const result = await loadCampaignListHistorySummaries(
      { $queryRaw: queryRaw } as never,
      'workspace-1',
      [
        {
          id: 'campaign-1',
          inviteLinks: [
            { id: 'remaining-link', joinedCount: 30, memberLimit: null, requestedCount: 0 },
          ],
        },
      ],
    );

    expect(queryRaw.mock.calls[0][0].values).toEqual(
      expect.arrayContaining(['campaign-1', 'remaining-link']),
    );
    expect(result.get('campaign-1')).toMatchObject({
      peakTotalAttributed: 30,
      drawdownFromPeak: 0,
      inviteLinksCount: 1,
    });
  });
});
