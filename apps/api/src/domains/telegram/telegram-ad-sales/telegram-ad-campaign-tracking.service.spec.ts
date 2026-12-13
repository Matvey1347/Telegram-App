import { NotFoundException } from '@nestjs/common';
import { TelegramAdCampaignTrackingService } from './telegram-ad-campaign-tracking.service';

const publishedAt = new Date('2026-03-05T12:00:00Z');

function placement(id: string, viewsCount: number | null) {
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
    telegramPost: {
      id: `post-${id}`,
      workspaceId: 'ws',
      telegramChannelId: channelId,
      telegramMessageId: '42',
      viewsCount,
    },
  };
}

function fixture() {
  const findFirst = jest.fn<Promise<unknown>, [unknown]>();
  const service = new TelegramAdCampaignTrackingService({
    telegramAdSale: { findFirst },
  } as never);
  return { service, findFirst };
}

describe('Telegram advertiser campaign tracking', () => {
  it('scopes reads to the workspace and returns 404 for an inaccessible sale', async () => {
    const { service, findFirst } = fixture();
    findFirst.mockResolvedValue(null);
    await expect(
      service.getCampaign('another-workspace', 'sale'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(findFirst.mock.calls[0][0]).toMatchObject({
      where: { id: 'sale', workspaceId: 'another-workspace' },
    });
  });

  it('sums distinct posts and keeps unobserved placements unknown', async () => {
    const { service, findFirst } = fixture();
    const first = placement('one', 24);
    const second = placement('two', 18);
    const untracked = { ...placement('three', null), telegramPost: null };
    findFirst.mockResolvedValue({
      advertiserName: 'Historical company',
      placements: [first, second, { ...first, id: 'duplicate' }, untracked],
    });
    const report = await service.getCampaign('ws', 'sale');
    expect(report.totals).toEqual({ views: 42, placements: 4, published: 4 });
    expect(report.channels.map((channel) => channel.views)).toEqual([
      24,
      18,
      null,
    ]);
    expect(report.channels[0].placements).toBe(2);
    expect(report.placements[0].postUrl).toBe('https://t.me/c/123/42');
    expect(report.placements[3]).toMatchObject({ views: null, postUrl: null });
  });

  it('keeps zero final views and discards a cross-workspace post reference', async () => {
    const { service, findFirst } = fixture();
    const foreign = placement('foreign', 14);
    foreign.telegramPost.workspaceId = 'another-workspace';
    const finished = {
      ...placement('finished', 18),
      deletedAt: publishedAt,
      actualViewsFinal: 0,
    };
    findFirst.mockResolvedValue({
      advertiserName: 'Company',
      placements: [foreign, finished],
    });
    const report = await service.getCampaign('ws', 'sale');
    expect(report.totals.views).toBe(0);
    expect(report.placements[0]).toMatchObject({ views: null, postUrl: null });
    expect(report.placements[1]).toMatchObject({
      views: 0,
      viewsFinal: true,
      postUrl: null,
    });
  });

  it.each(['UNVERIFIED', 'VERIFIED'])(
    'ignores a %s managed link without confirmed message identity',
    async (verification) => {
      const { service, findFirst } = fixture();
      const row = placement('one', 42);
      findFirst.mockResolvedValue({
        advertiserName: 'Company',
        placements: [
          {
            ...row,
            managedPost: {
              workspaceId: 'ws',
              telegramChannelId: row.telegramChannel.id,
              status: 'PUBLISHED',
              telegramIdVerificationStatus: verification,
              telegramMessageIds: verification === 'VERIFIED' ? ['21'] : ['42'],
            },
          },
        ],
      });
      const report = await service.getCampaign('ws', 'sale');
      expect(report.totals.views).toBeNull();
      expect(report.placements[0]).toMatchObject({
        views: null,
        postUrl: null,
      });
    },
  );
});
