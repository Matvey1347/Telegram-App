import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { campaignDetailMetrics } from './ad-campaign-detail-metrics';
import { loadDashboardCampaignInputs, loadEffectiveWindowIds } from './ad-campaign-effective-windows';
import { ensureDefaultCampaignInviteWindows, loadDueCampaignInviteWindows } from './ad-campaign-invite-window-sync';
import { replaceCampaignInviteLinks } from './ad-campaign-link-selection';
import { loadCampaignListHistorySummaries } from './ad-campaign-list-history-summary';
import { buildAdCampaignPageIdQuery } from './ad-campaign-list-query';
import { AdCampaignListReadService } from './ad-campaign-list-read.service';

const connectionString = process.env.INVITE_LINKS_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('campaign invite windows in PostgreSQL', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let channelId: string;
  beforeAll(async () => {
    const target = new URL(connectionString!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname))
      throw new Error('Local invite links database only');
    db = testPrismaClient({ adapter: new PrismaPg({ connectionString }) });
  });
  beforeEach(async () => {
    workspaceId = (await db.workspace.create({ data: { name: 'Invite windows QA' } })).id;
    channelId = (await db.telegramChannel.create({ data: { workspaceId, title: 'Fixture' } })).id;
  });
  afterEach(async () => db.workspace.delete({ where: { id: workspaceId } }));
  afterAll(async () => db?.$disconnect());

  const prisma = () => db as unknown as PrismaService;
  const campaign = (title: string, date: string, joinedCount = 0) =>
    db.adCampaign.create({
      data: {
        workspaceId, telegramChannelId: channelId, title, joinedCount,
        price: 7371, currency: 'UAH', priceInPrimaryCurrency: 7371, exchangeRateToPrimary: 1,
        placementDate: new Date(`${date}T00:00:00Z`),
      },
    });
  const link = (adCampaignId: string, requestedCount: number, joinedCount = 0, suffix = '') =>
    db.telegramInviteLink.create({
      data: {
        workspaceId, telegramChannelId: channelId, adCampaignId, name: 'L',
        url: `https://t.me/+${adCampaignId}${suffix}`, joinedCount, requestedCount,
        lastSyncedAt: new Date(),
      },
    });
  const window = (adCampaignId: string, inviteLinkId: string, pendingCount: number, configurationToken?: string) =>
    db.adCampaignInviteLinkWindow.create({
      data: {
        adCampaignId, inviteLinkId, fromDate: '2026-12-07', timezone: 'Europe/Kyiv',
        joinedCount: 0, pendingCount, configurationToken,
      },
    });
  const rates = { convertCurrency: (amount: number) => Promise.resolve(amount), getRate: () => 1 };
  const listed = async (id: string) => {
    const list = await new AdCampaignListReadService(
      prisma(),
      { resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId) } as never,
      {
        prepareRateSource: () => Promise.resolve(rates),
        prepareHistoricalRateSources: (_: string, dates: Date[]) =>
          Promise.resolve(new Map(dates.map((date) => [date.toISOString(), rates]))),
      } as never,
    ).findAll('user', { displayCurrency: 'UAH' });
    return list.items.find((item) => item.id === id)!.analytics;
  };
  /** What the campaign card shows, in total and per link. The list must show the same total. */
  const shown = async (id: string) => {
    const { analytics } = await campaignDetailMetrics(prisma(), await db.adCampaign.findUniqueOrThrow({ where: { id } }));
    const { joinedCount, requestedCount, attributedCount } = analytics;
    expect(await listed(id)).toMatchObject({ joinedCount, requestedCount, attributedCount });
    // `requests` of a link already includes the people who joined.
    return { total: attributedCount, links: analytics.linkFunnels.map((row) => [row.inviteLinkId, row.requests]) };
  };

  it('counts everything the link brought when only one campaign ever had it', async () => {
    const only = await campaign('single', '2026-12-07');
    const own = await link(only.id, 1078);
    const automatic = await window(only.id, own.id, 44);

    expect(await loadEffectiveWindowIds(prisma(), [only.id])).toEqual(new Set());
    expect(await shown(only.id)).toEqual({ total: 1078, links: [[own.id, 1078]] });
    // The daily sync neither creates nor refreshes a window for it.
    await db.adCampaignInviteLinkWindow.delete({ where: { id: automatic.id } });
    expect((await loadDueCampaignInviteWindows(prisma(), workspaceId, [channelId], new Date())).size).toBe(0);
    expect(await db.adCampaignInviteLinkWindow.count({ where: { adCampaignId: only.id } })).toBe(0);
  });

  it('recognizes earlier owners from primary links, snapshots and windows, but not equal or later dates', async () => {
    const earlier = await campaign('earlier', '2026-11-01');
    const current = await campaign('current', '2026-12-07');
    const same = await campaign('same date', '2026-12-07');
    const later = await campaign('later', '2026-12-08');
    const primary = await link(current.id, 1);
    const snapshot = await link(current.id, 1, 0, 'snapshot');
    const held = await link(current.id, 1, 0, 'held');
    const notEarlier = await link(current.id, 1, 0, 'later');
    await db.adCampaign.update({ where: { id: earlier.id }, data: { telegramInviteLinkId: primary.id } });
    await db.adCampaign.update({ where: { id: same.id }, data: { telegramInviteLinkId: notEarlier.id } });
    await db.telegramInviteLinkSnapshot.create({ data: {
      workspaceId, telegramChannelId: channelId, inviteLinkId: snapshot.id,
      adCampaignId: earlier.id, syncedAt: new Date('2026-11-02T00:00:00Z'),
    } });
    await window(earlier.id, held.id, 1);
    await window(later.id, notEarlier.id, 1);
    const expected = await Promise.all([primary, snapshot, held, notEarlier].map((item) => window(current.id, item.id, 1)));

    expect(await loadEffectiveWindowIds(prisma(), [current.id])).toEqual(new Set(expected.slice(0, 3).map(({ id }) => id)));
  });

  it('preloads windows using placement date before start date for the selected period', async () => {
    const included = await campaign('included', '2026-12-07');
    const outside = await campaign('outside', '2026-11-07');
    await db.adCampaign.update({ where: { id: outside.id }, data: { startedAt: new Date('2026-12-07T00:00:00Z') } });
    const first = await link(included.id, 1);
    const second = await link(outside.id, 1);
    await window(included.id, first.id, 1, 'manual');
    await window(outside.id, second.id, 1, 'manual');

    const { windows } = await loadDashboardCampaignInputs(prisma(), workspaceId,
      new Date('2026-12-01T00:00:00Z'), new Date('2026-12-31T23:59:59Z'));
    expect(windows.map(({ adCampaignId }) => adCampaignId)).toEqual([included.id]);
  });

  it('preloads bot links for campaigns in the dashboard period even without invite windows', async () => {
    const included = await campaign('included bot', '2026-12-07');
    const outside = await campaign('outside bot', '2026-11-07');
    const bot = await link(included.id, 0, 0, 'bot');
    const other = await link(outside.id, 0, 0, 'other');
    await db.adCampaignBotInviteLink.createMany({ data: [
      { adCampaignId: included.id, inviteLinkId: bot.id },
      { adCampaignId: outside.id, inviteLinkId: other.id },
    ] });
    const inputs = await loadDashboardCampaignInputs(prisma(), workspaceId,
      new Date('2026-12-01T00:00:00Z'), new Date('2026-12-31T23:59:59Z'));
    expect(inputs.windows).toEqual([]);
    expect(inputs.botLinkIds).toEqual([bot.id]);
  });

  it('does not count an earlier campaign twice when its link moves on before any sync', async () => {
    const earlier = await campaign('earlier', '2026-11-01', 500);
    const later = await campaign('later', '2026-12-07');
    const shared = await link(earlier.id, 44, 500);
    await replaceCampaignInviteLinks(db, workspaceId, later.id, [shared.id]);
    // Also when the later campaign already has an end date.
    await db.adCampaign.update({ where: { id: later.id }, data: { endedAt: new Date('2026-12-08T00:00:00Z') } });

    await ensureDefaultCampaignInviteWindows(prisma(), workspaceId, [channelId]);
    const due = await loadDueCampaignInviteWindows(prisma(), workspaceId, [channelId], new Date());
    expect(due.get(channelId)).toEqual([expect.objectContaining({ campaignId: later.id, inviteLinkId: shared.id })]);
    await db.adCampaignInviteLinkWindow.updateMany({
      where: { adCampaignId: later.id }, data: { joinedCount: 0, pendingCount: 44, computedAt: new Date() },
    });
    expect(await shown(later.id)).toEqual({ total: 44, links: [[shared.id, 44]] });
    // Its link moved on, so only the stored total is left.
    expect(await shown(earlier.id)).toEqual({ total: 500, links: [] });
  });

  it('keeps a window the user set, in the numbers and in the sort order', async () => {
    const narrowed = await campaign('narrowed', '2026-12-07');
    const plain = await campaign('plain', '2026-12-06');
    const first = await link(narrowed.id, 0, 900);
    await link(plain.id, 0, 100);
    const own = await window(narrowed.id, first.id, 3, 'set-by-user');

    expect(await loadEffectiveWindowIds(prisma(), [narrowed.id, plain.id])).toEqual(new Set([own.id]));
    expect(await shown(narrowed.id)).toEqual({ total: 3, links: [[first.id, 3]] });
    const sorted = () => db.$queryRaw<{ id: string }[]>(
      buildAdCampaignPageIdQuery(workspaceId, { sort: 'joined_desc' }, 0, 10),
    ).then((rows) => rows.map((row) => row.id));
    expect(await sorted()).toEqual([plain.id, narrowed.id]);
    // The same window left by the old automatic rule is ignored: the link's 900 counts.
    await db.adCampaignInviteLinkWindow.update({ where: { id: own.id }, data: { configurationToken: null } });
    expect(await sorted()).toEqual([narrowed.id, plain.id]);
    expect(await shown(narrowed.id)).toEqual({ total: 900, links: [[first.id, 900]] });
  });

  it('sorts by the joins the card shows, capped at the member limit of the link', async () => {
    const limited = await campaign('limited', '2026-12-07');
    const plain = await campaign('plain', '2026-12-06');
    const capped = await link(limited.id, 0, 627);
    await link(plain.id, 0, 100);
    await db.telegramInviteLink.update({ where: { id: capped.id }, data: { memberLimit: 50 } });

    expect(await shown(limited.id)).toEqual({ total: 50, links: [[capped.id, 50]] });
    const sorted = (sort: 'joined_desc' | 'joined_asc') => db.$queryRaw<{ id: string }[]>(
      buildAdCampaignPageIdQuery(workspaceId, { sort }, 0, 10),
    ).then((rows) => rows.map((row) => row.id));
    expect(await sorted('joined_desc')).toEqual([plain.id, limited.id]);
    expect(await sorted('joined_asc')).toEqual([limited.id, plain.id]);
    // A window set by hand is capped the same way.
    await window(limited.id, capped.id, 0, 'set-by-user');
    await db.adCampaignInviteLinkWindow.updateMany({ where: { adCampaignId: limited.id }, data: { joinedCount: 300 } });
    expect(await shown(limited.id)).toEqual({ total: 50, links: [[capped.id, 50]] });
    expect(await sorted('joined_desc')).toEqual([plain.id, limited.id]);
  });

  it('caps the peak at the member limit too, and keeps snapshots without a joined count unknown', async () => {
    const limited = await campaign('limited', '2026-12-07');
    const plain = await campaign('plain', '2026-12-06');
    const capped = await link(limited.id, 0, 40);
    const free = await link(plain.id, 0, 40);
    await db.telegramInviteLink.update({ where: { id: capped.id }, data: { memberLimit: 50 } });
    const snapshot = (adCampaignId: string, inviteLinkId: string, day: number, joinedCount: number | null) => ({
      workspaceId, telegramChannelId: channelId, adCampaignId, inviteLinkId, joinedCount, requestedCount: 0,
      syncedAt: new Date(Date.UTC(2026, 11, day)),
    });
    await db.telegramInviteLinkSnapshot.createMany({ data: [
      snapshot(limited.id, capped.id, 8, 627), snapshot(limited.id, capped.id, 9, null), snapshot(plain.id, free.id, 8, 627),
    ] });

    const read = await loadCampaignListHistorySummaries(prisma(), workspaceId, [
      { id: limited.id, inviteLinks: [{ id: capped.id, joinedCount: 40, memberLimit: 50, requestedCount: 0 }] },
      { id: plain.id, inviteLinks: [{ id: free.id, joinedCount: 40, memberLimit: null, requestedCount: 0 }] },
    ]);
    expect(read.get(limited.id)).toMatchObject({ currentJoinedCount: 40, peakJoinedCount: 50, peakTotalAttributed: 50 });
    expect(read.get(plain.id)).toMatchObject({ currentJoinedCount: 40, peakJoinedCount: 627, peakTotalAttributed: 627 });
  });
});
