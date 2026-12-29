import * as botShare from '../../growth/ad-campaigns/bot-request-share';
import { creativeVerdicts } from './creative-verdicts';

describe('creativeVerdicts', () => {
  it('counts already approved requests in the creative funnel', async () => {
    const campaign = {
      workspaceCreativeId: 'creative',
      telegramChannelId: 'channel',
      telegramChannel: { title: 'Channel' },
      price: 10,
      currency: 'USD',
      sourcePostViews: 2000,
      joinedCount: 100,
      retention7d: null,
      inviteLinks: [{ id: 'link', joinedCount: 100, requestedCount: 0, lastSyncedAt: new Date() }],
      inviteLinkWindows: [],
    };
    const prisma = {
      adCampaign: { findMany: async () => [campaign], groupBy: async () => [] },
      telegramChannel: { findMany: async () => [] },
    };
    const result = await creativeVerdicts(prisma as never, 'workspace', ['creative']);
    expect(result.get('creative')?.verdict).toBe('good');
    expect(result.get('creative')?.channels[0].verdict).toBe('good');
  });

  it('adds the bot request share, as the campaign card does', async () => {
    const campaign = {
      id: 'ad1', workspaceCreativeId: 'creative', telegramChannelId: 'channel', telegramChannel: { title: 'Channel' },
      price: 10, currency: 'USD', sourcePostViews: 2000, joinedCount: 30, retention7d: null,
      inviteLinks: [{ id: 'link', joinedCount: 30, requestedCount: 0, lastSyncedAt: new Date() }],
      inviteLinkWindows: [],
    };
    const prisma = {
      adCampaign: { findMany: async () => [campaign], groupBy: async () => [] },
      telegramChannel: { findMany: async () => [] },
    };
    const shares = jest.spyOn(botShare, 'campaignBotRequestShares').mockResolvedValue({ shares: new Map([['ad1', 170]]), botLinkIds: new Set() });
    const result = await creativeVerdicts(prisma as never, 'workspace', ['creative']);
    // 30 joined of 200 applications: a losing step, not 30 of 30.
    expect(result.get('creative')?.verdict).toBe('bad');
    expect(shares).toHaveBeenCalledWith(prisma, 'workspace', ['ad1']);
  });

  it('does not count a bot link attached as an ordinary link twice', async () => {
    const campaign = {
      id: 'ad1', workspaceCreativeId: 'creative', telegramChannelId: 'channel',
      telegramChannel: { title: 'Channel' },
      price: 10, currency: 'USD', sourcePostViews: 2000, joinedCount: 0, retention7d: null,
      inviteLinks: [
        { id: 'bot', joinedCount: 0, requestedCount: 900, lastSyncedAt: new Date() },
        { id: 'own', joinedCount: 100, requestedCount: 0, lastSyncedAt: new Date() },
      ],
      inviteLinkWindows: [],
    };
    const prisma = {
      adCampaign: { findMany: async () => [campaign], groupBy: async () => [] },
      telegramChannel: { findMany: async () => [] },
    };
    jest.spyOn(botShare, 'campaignBotRequestShares').mockResolvedValue({ shares: new Map([['ad1', 0]]), botLinkIds: new Set(['bot']) });
    const result = await creativeVerdicts(prisma as never, 'workspace', ['creative']);
    // 100 joined of 100 own applications; the 900 of the bot link are not the ad's own.
    expect(result.get('creative')?.verdict).toBe('good');
  });

  it('caps the joins of a link at its member limit, as the campaign card does', async () => {
    const link = { id: 'link', joinedCount: 100, requestedCount: 100, lastSyncedAt: new Date(), memberLimit: 10 };
    const campaign = {
      id: 'ad1', workspaceCreativeId: 'creative', telegramChannelId: 'channel', telegramChannel: { title: 'Channel' },
      price: 10, currency: 'USD', sourcePostViews: 2000, joinedCount: 100, retention7d: null, inviteLinkWindows: [],
    };
    // Like Prisma: only the selected link fields come back.
    const findMany = async ({ select }: { select: { inviteLinks: { select: Record<string, boolean> } } }) => [{
      ...campaign,
      inviteLinks: [Object.fromEntries(Object.entries(link).filter(([key]) => select.inviteLinks.select[key]))],
    }];
    const prisma = {
      adCampaign: { findMany, groupBy: async () => [] },
      adCampaignBotInviteLink: { findMany: async () => [] },
    };
    jest.spyOn(botShare, 'campaignBotRequestShares').mockResolvedValue({ shares: new Map(), botLinkIds: new Set() });
    const result = await creativeVerdicts(prisma as never, 'workspace', ['creative']);
    // 10 of 110 applications joined, not 100 of 200.
    expect(result.get('creative')?.verdict).toBe('bad');
  });
});
