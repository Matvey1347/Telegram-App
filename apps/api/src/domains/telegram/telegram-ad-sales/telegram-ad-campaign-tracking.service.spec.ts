import { NotFoundException } from '@nestjs/common';
import { TelegramAdCampaignTrackingService } from './telegram-ad-campaign-tracking.service';
import { campaignTimeline } from './telegram-ad-campaign-history';

const publishedAt = new Date('2026-03-05T12:00:00Z');

function placement(id: string) {
  const channelId = `channel-${id}`;
  return {
    id,
    status: 'PUBLISHED',
    publishedAt,
    deletedAt: null,
    actualViewsFinal: null,
    telegramChannel: {
      id: channelId,
      title: channelId,
      telegramChatId: '-100123',
    },
    creativeKey: 'saved-creative',
    creativeSnapshot: { preview: 'Campaign copy', mediaKind: null },
  };
}

function observed(placementId: string, hour: number, views: number) {
  return {
    placementId,
    id: `post-${placementId}`,
    telegramMessageId: '42',
    text: 'Campaign copy',
    formattedText: null,
    hasMedia: false,
    mediaKind: null,
    imageUrls: [],
    viewsCount: views,
    series: [
      { at: new Date(+publishedAt + hour * 3_600_000).toISOString(), views },
    ],
  };
}

function fixture() {
  const findFirst = jest.fn<Promise<unknown>, [unknown]>();
  const history = jest.fn().mockResolvedValue([]);
  const service = new TelegramAdCampaignTrackingService({
    telegramAdSale: { findFirst },
    $queryRaw: history,
  } as never);
  return { service, findFirst, history };
}

describe('Telegram advertiser campaign tracking', () => {
  it('uses the last point per UTC day for longer campaigns', () => {
    expect(
      campaignTimeline([
        {
          postKey: 'one',
          series: [
            { at: '2026-03-05T12:00:00Z', views: 6 },
            { at: '2026-03-05T14:00:00Z', views: 8 },
          ],
        },
        { postKey: 'two', series: [{ at: '2026-03-13T12:00:00Z', views: 12 }] },
      ]),
    ).toEqual([
      { at: '2026-03-05T14:00:00.000Z', views: 8 },
      { at: '2026-03-13T12:00:00.000Z', views: 20 },
    ]);
  });

  it('scopes reads to the workspace and returns 404 for an inaccessible sale', async () => {
    const { service, findFirst, history } = fixture();
    findFirst.mockResolvedValue(null);
    await expect(
      service.getCampaign('another-workspace', 'sale'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(findFirst.mock.calls[0][0]).toMatchObject({
      where: { id: 'sale', workspaceId: 'another-workspace' },
    });
    expect(history).not.toHaveBeenCalled();
  });

  it('groups matching creatives and accumulates the last observed views once per post', async () => {
    const { service, findFirst, history } = fixture();
    const first = placement('one');
    findFirst.mockResolvedValue({
      advertiserName: 'Historical company',
      placements: [
        first,
        placement('two'),
        { ...first, id: 'duplicate' },
        placement('unknown'),
      ],
    });
    const firstObservation = observed(first.id, 1, 24);
    history.mockResolvedValue([
      firstObservation,
      observed('two', 2, 18),
      { ...firstObservation, placementId: 'duplicate' },
    ]);
    const report = await service.getCampaign('ws', 'sale');
    expect(report.totals).toEqual({ views: 42, placements: 4, published: 4 });
    expect(report.timeline.map((point) => point.views)).toEqual([24, 42]);
    expect(report.channels.map((channel) => channel.views)).toEqual([
      24,
      18,
      null,
    ]);
    expect(report.channels[0].placements).toBe(2);
    expect(report.creatives).toEqual([
      {
        key: 'saved-creative',
        preview: 'Campaign copy',
        mediaKind: null,
        placements: 4,
        views: 42,
      },
    ]);
    expect(report.placements[0].postUrl).toBe('https://t.me/c/123/42');
    expect(report.placements[3]).toMatchObject({
      views: null,
      series: [],
      postUrl: null,
    });
    expect(history).toHaveBeenCalledTimes(1);
  });

  it('keeps zero final views and uses the observed creative when its content changed', async () => {
    const { service, findFirst, history } = fixture();
    const finished = {
      ...placement('finished'),
      deletedAt: publishedAt,
      actualViewsFinal: 0,
    };
    findFirst.mockResolvedValue({
      advertiserName: 'Company',
      placements: [finished],
    });
    history.mockResolvedValue([
      { ...observed(finished.id, 0, 0), text: 'Edited copy' },
    ]);
    const report = await service.getCampaign('ws', 'sale');
    expect(report.totals.views).toBe(0);
    expect(report.placements[0]).toMatchObject({
      views: 0,
      viewsFinal: true,
      postUrl: null,
    });
    expect(report.creatives[0].preview).toBe('Edited copy');
    expect(report.creatives[0].key).not.toBe(finished.creativeKey);
  });
});
