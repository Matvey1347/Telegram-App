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
    };
    const result = await creativeVerdicts(prisma as never, 'workspace', ['creative']);
    expect(result.get('creative')?.verdict).toBe('good');
    expect(result.get('creative')?.channels[0].verdict).toBe('good');
  });
});
