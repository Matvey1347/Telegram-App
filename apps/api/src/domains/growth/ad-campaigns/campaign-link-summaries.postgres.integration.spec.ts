import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { readChannelRequestPrices } from '../../operations/dashboard/dashboard-comparison-campaign-price';
import { DashboardReadService } from '../../operations/dashboard/dashboard-read.service';
import { DashboardService } from '../../operations/dashboard/dashboard.service';
import { TelegramChannelFinancialReadService } from '../../telegram/telegram-channels/telegram-channel-financial-read.service';
import { AdHypothesesService } from '../ad-hypotheses/ad-hypotheses.service';
import { AdSystemHypothesesService } from '../ad-hypotheses/ad-system-hypotheses.service';
import { campaignDetailMetrics } from './ad-campaign-detail-metrics';

const connectionString = process.env.INVITE_LINKS_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

/** Every summary must show what the campaign itself shows. */
integration('summaries of campaigns with link windows in PostgreSQL', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let channelId: string;
  beforeAll(() => {
    const target = new URL(connectionString!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname))
      throw new Error('Local invite links database only');
    db = testPrismaClient({ adapter: new PrismaPg({ connectionString }) });
  });
  beforeEach(async () => {
    workspaceId = (await db.workspace.create({ data: { name: 'Link summaries QA', primaryCurrency: 'UAH', secondaryCurrency: 'UAH' } })).id;
    channelId = (await db.telegramChannel.create({ data: { workspaceId, title: 'Fixture', kpiCurrency: 'UAH' } })).id;
  });
  afterEach(async () => db.workspace.delete({ where: { id: workspaceId } }));
  afterAll(async () => db?.$disconnect());

  const campaign = (date: string, joinedCount = 0) =>
    db.adCampaign.create({
      data: {
        workspaceId, telegramChannelId: channelId, title: date, joinedCount, status: 'active',
        price: 9_000, currency: 'UAH', priceInPrimaryCurrency: 9_000, exchangeRateToPrimary: 1,
        placementDate: new Date(`${date}T00:00:00Z`),
      },
    });
  const link = (adCampaignId: string, name: string, joinedCount: number, requestedCount: number, extra: { memberLimit?: number; requestedObserved?: boolean } = {}) =>
    db.telegramInviteLink.create({
      data: {
        workspaceId, telegramChannelId: channelId, adCampaignId, name, joinedCount, requestedCount,
        url: `https://t.me/+${adCampaignId}${name}`, lastSyncedAt: new Date(), ...extra,
      },
    });
  const window = (adCampaignId: string, inviteLinkId: string, data: {
    joinedCount: number | null; pendingCount: number | null; currentRequests?: boolean; configurationToken?: string; fromDate?: string;
  }) => db.adCampaignInviteLinkWindow.create({
    data: { adCampaignId, inviteLinkId, fromDate: '2026-11-12', timezone: 'Europe/Kyiv', ...data },
  });

  async function shown() {
    const prisma = db as unknown as PrismaService;
    const rates = { convertCurrency: (amount: number) => Promise.resolve(amount), getRate: () => 1 };
    const conversion = {
      prepareRateSource: () => Promise.resolve(rates),
      prepareHistoricalRateSources: (_: string, dates: Date[]) =>
        Promise.resolve(new Map(dates.map((date) => [date.toISOString(), rates]))),
    } as never;
    const access = { resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId) } as never;
    const spend = await db.adCampaign.aggregate({ where: { workspaceId }, _sum: { price: true } });
    const account = await db.account.create({ data: { workspaceId, name: 'A', currency: 'UAH' } });
    await db.transaction.create({
      data: {
        workspaceId, accountId: account.id, telegramChannelId: channelId, type: 'expense', category: 'Advertising', currency: 'UAH',
        amount: spend._sum.price!, amountInPrimaryCurrency: spend._sum.price!, exchangeRateToPrimary: 1, date: new Date('2026-11-12T00:00:00Z'),
        categoryId: (await db.transactionCategory.create({ data: { workspaceId, type: 'expense', key: 'advertising', name: 'Advertising' } })).id,
      },
    });
    const channel = (await new TelegramChannelFinancialReadService(prisma, conversion, { windowsForChannels: () => Promise.resolve(new Map()) } as never)
      .buildChannelFinancialSummaryPreview(workspaceId, [{ id: channelId, kpiCurrency: 'UAH' }] as never)).get(channelId)!;
    const manual = await db.adHypothesis.create({
      data: {
        workspaceId, telegramChannelId: channelId, name: 'H',
        campaigns: { create: (await db.adCampaign.findMany({ where: { workspaceId } })).map(({ id }) => ({ workspaceId, adCampaignId: id })) },
      },
    });
    const system = new AdSystemHypothesesService(prisma, conversion);
    const hypotheses = new AdHypothesesService(prisma, access, system);
    const list = await hypotheses.list('user', { displayCurrency: 'UAH' });
    const detail = await hypotheses.getById('user', manual.id, 'UAH');
    const dashboard = await new DashboardService(access, conversion, new DashboardReadService(prisma, conversion))
      .summary('user', { dateFrom: '2026-11-01', dateTo: '2026-12-31' });
    const comparison = await readChannelRequestPrices(prisma, workspaceId, [channelId],
      { from: new Date('2026-11-01'), to: new Date('2026-12-31') });
    const campaigns = await db.adCampaign.findMany({ where: { workspaceId } });
    const metrics = await Promise.all(campaigns.map((row) => campaignDetailMetrics(prisma, row)));
    const own = metrics.reduce<number | null>((sum, { analytics }) =>
      sum == null || analytics.attributedCount == null ? null : sum + analytics.attributedCount, 0);
    return {
      campaigns: own,
      totals: [
        channel.totalAttributedSubscribers,
        ...list.items.map(({ summary }) => summary.totalAttributedSubscribers),
        detail.summary.totalAttributedSubscribers,
      ],
      cpas: [
        channel.avgCpa,
        ...list.items.map(({ summary }) => summary.avgCpaDisplay),
        detail.summary.avgCpaDisplay,
        dashboard.channelPerformance[0].cpa,
        comparison.get(channelId),
      ],
      dashboard,
    };
  }

  it('leaves out what a window set by hand excludes, and ignores the automatic one next to it', async () => {
    const narrowed = await campaign('2026-11-12', 405);
    const byHand = await link(narrowed.id, 'hand', 400, 100);
    const automatic = await link(narrowed.id, 'auto', 5, 795);
    await db.adCampaign.update({ where: { id: narrowed.id }, data: { telegramInviteLinkId: byHand.id } });
    await window(narrowed.id, byHand.id, { joinedCount: 0, pendingCount: 100, currentRequests: true, configurationToken: 'by-hand' });
    await window(narrowed.id, automatic.id, { joinedCount: 5, pendingCount: 300 });

    const result = await shown();
    expect(result.campaigns).toBe(900);
    expect(new Set(result.totals)).toEqual(new Set([900]));
    for (const cpa of result.cpas) expect(cpa).toBeCloseTo(9_000 / 900, 6);
    expect(result.dashboard.totalJoinedFromAds).toBe(5);
    expect(result.dashboard.averageCPA).toBeCloseTo(9_000 / 900, 6);
  });

  it('ranks a campaign to a closed channel that has only waiting requests', async () => {
    const closed = await campaign('2026-11-12');
    await link(closed.id, 'own', 0, 50);

    const result = await shown();
    expect(result.campaigns).toBe(50);
    for (const cpa of result.cpas) expect(cpa).toBeCloseTo(180, 6);
    for (const ranking of [result.dashboard.bestCampaigns, result.dashboard.worstCampaigns])
      expect(ranking.map(({ id, cpa }) => [id, cpa])).toEqual([[closed.id, 180]]);
  });

  it('counts everything when only an automatic window of a never reused link is stored', async () => {
    const only = await campaign('2026-11-12');
    const own = await link(only.id, 'own', 60, 540);
    await window(only.id, own.id, { joinedCount: 0, pendingCount: 44 });

    const result = await shown();
    expect(result.campaigns).toBe(600);
    expect(new Set(result.totals)).toEqual(new Set([600]));
    for (const cpa of result.cpas) expect(cpa).toBeCloseTo(9_000 / 600, 6);
    expect(result.dashboard.totalJoinedFromAds).toBe(60);
  });

  it('does not count the people of an earlier campaign again when its link moved on', async () => {
    const earlier = await campaign('2026-11-02', 500);
    const later = await campaign('2026-12-07');
    const shared = await link(later.id, 'shared', 530, 14);
    await db.adCampaign.update({ where: { id: earlier.id }, data: { telegramInviteLinkId: shared.id } });
    await window(later.id, shared.id, { joinedCount: 30, pendingCount: 14, fromDate: '2026-12-07' });

    const result = await shown();
    expect(result.campaigns).toBe(544);
    expect(new Set(result.totals)).toEqual(new Set([544]));
    for (const cpa of result.cpas) expect(cpa).toBeCloseTo(18_000 / 544, 6);
    expect(result.dashboard.totalJoinedFromAds).toBe(530);
  });

  it('shows no cost per subscriber while a window set by hand is not counted yet', async () => {
    const waiting = await campaign('2026-11-12', 900);
    const own = await link(waiting.id, 'own', 900, 0);
    await window(waiting.id, own.id, { joinedCount: null, pendingCount: null, configurationToken: 'by-hand' });

    const result = await shown();
    expect(result.campaigns).toBeNull();
    expect(new Set(result.cpas)).toEqual(new Set([null]));
    expect(result.dashboard.averageCPA).toBeNull();
  });

  it('caps a link at its member limit, and never revives a stored total next to links', async () => {
    const capped = await campaign('2026-11-12');
    const limited = await link(capped.id, 'limited', 627, 0, { memberLimit: 500 });
    await window(capped.id, limited.id, { joinedCount: 0, pendingCount: 0 });
    const waiting = await campaign('2026-11-13', 900);
    await link(waiting.id, 'waiting', 0, 100);

    const result = await shown();
    expect(result.campaigns).toBe(600);
    expect(new Set(result.totals)).toEqual(new Set([600]));
    expect(result.cpas[0]).toBeCloseTo(18_000 / 600, 6);
    expect(result.dashboard.totalJoinedFromAds).toBe(500);
  });

  it('shows no cost while Telegram never reported the requests of a link', async () => {
    const unread = await campaign('2026-11-12');
    const own = await link(unread.id, 'own', 10, 20, { requestedObserved: false });
    await window(unread.id, own.id, { joinedCount: 10, pendingCount: 20, currentRequests: true, configurationToken: 'by-hand' });

    const result = await shown();
    expect(result.campaigns).toBeNull();
    expect(new Set(result.cpas)).toEqual(new Set([null]));
    expect(result.dashboard.averageCPA).toBeNull();
  });

  it.each([
    ['with an effective window', true],
    ['without a window', false],
  ])('adds the requests the system bot brought to a campaign %s', async (_name, windowed) => {
    const tracked = await campaign('2026-11-12');
    await db.adCampaign.update({
      where: { id: tracked.id },
      data: { startedAt: new Date('2026-11-12T00:00:00Z'), endedAt: new Date('2026-11-14T00:00:00Z'), sourcePostViews: 1_000 },
    });
    const own = await link(tracked.id, 'own', 400, 100);
    if (windowed) await window(tracked.id, own.id, { joinedCount: 0, pendingCount: 100, currentRequests: true, configurationToken: 'by-hand' });
    const bot = await db.telegramInviteLink.create({
      data: { workspaceId, telegramChannelId: channelId, name: 'bot', url: `https://t.me/+bot${tracked.id}`, createsJoinRequest: true },
    });
    await db.adCampaignBotInviteLink.create({ data: { adCampaignId: tracked.id, inviteLinkId: bot.id } });
    await db.telegramInviteLinkSnapshot.createMany({
      data: [['2026-11-11', 10], ['2026-11-13', 60]].map(([date, requestedCount]) => ({
        workspaceId, telegramChannelId: channelId, inviteLinkId: bot.id, joinedCount: 0,
        requestedCount: Number(requestedCount), syncedAt: new Date(`${date}T12:00:00Z`),
      })),
    });

    const result = await shown();
    const expected = windowed ? 150 : 550;
    expect(result.campaigns).toBe(expected);
    expect(new Set(result.totals)).toEqual(new Set([expected]));
    for (const cpa of result.cpas) expect(cpa).toBeCloseTo(9_000 / expected, 6);
    expect(result.dashboard.averageCPA).toBeCloseTo(9_000 / expected, 6);
  });
});
