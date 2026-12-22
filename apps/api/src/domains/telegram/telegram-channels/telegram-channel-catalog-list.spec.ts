/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unnecessary-type-assertion -- focused Prisma read double and Jest matcher assertions */
import { TelegramChannelCatalogListService } from './telegram-channel-catalog-list.service';

const channelRow = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  workspaceId: 'workspace-1',
  title: `Channel ${id}`,
  currentSubscribersCount: 500,
  activeSubscribersWindow: 30,
  adBaseCpm: null,
  adBaseCurrency: null,
  lastPublicSyncedAt: null,
  presentationIcon: null,
  publicationScheduleAssignment: { id: 'sched-1' },
  adAnalyses: [],
  _count: { adAnalyses: 0 },
  adminLinks: [{ id: 'a1', telegramUserAccountIntegrationId: 'acc-1' }],
  sourceAccesses: [
    {
      id: 's1',
      sourceId: 'bot',
      sourceType: 'BOT',
      canPostMessages: false,
      lastCheckedAt: null,
    },
  ],
  audienceSnapshots: [
    {
      collectedAt: new Date('2026-01-01T00:00:00Z'),
      subscribersCount: 700,
      activeSubscribersEstimate: 300,
      viewRate: 0.4,
      avgViewsAdjusted: 200,
      avgReactionsAdjusted: 10,
      dataQuality: 'GOOD',
      dataQualityReason: null,
      hasExternalTrafficAnomaly: false,
      hasSubscriberBasePollution: false,
      postsWindow: 20,
    },
  ],
  syncSourceStates: [],
  statsSnapshots: [],
  ...extra,
});

function build(rows: unknown[], total = rows.length) {
  const prisma = {
    telegramChannel: {
      findMany: jest.fn().mockResolvedValue(rows),
      count: jest
        .fn()
        .mockResolvedValueOnce(total)
        .mockResolvedValueOnce(7)
        .mockResolvedValueOnce(2),
    },
  };
  const compat = {
    timePostsByChannelIds: jest.fn().mockResolvedValue(new Map()),
  };
  const financial = {
    buildChannelFinancialSummaryPreview: jest.fn().mockResolvedValue(new Map()),
    displayCards: jest.fn(),
  };
  const booking = {
    summariesForChannels: jest.fn().mockResolvedValue(new Map()),
  };
  const trend = {
    summariesForChannels: jest.fn().mockResolvedValue(new Map()),
  };
  const traffic = {
    summariesForChannels: jest.fn().mockResolvedValue(new Map()),
  };
  const service = new TelegramChannelCatalogListService(
    prisma as never,
    {} as never,
    { workspace: jest.fn().mockResolvedValue('workspace-1') } as never,
    compat as never,
    financial as never,
    booking as never,
    trend as never,
    traffic as never,
    { productionUsername: '@sys_bot' } as never,
  );
  return { service, prisma, compat, financial, booking, trend, traffic };
}

describe('TelegramChannelCatalogListService.findAll (list mapping)', () => {
  it('scopes by workspace, paginates, orders and reads each relation once (no N+1)', async () => {
    const { service, prisma, compat, financial, booking, trend, traffic } =
      build([channelRow('c1'), channelRow('c2')], 12);

    const result = await service.findAll('user-1', { page: 2 } as never);

    expect(prisma.telegramChannel.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.telegramChannel.count).toHaveBeenCalledTimes(3);
    expect(prisma.telegramChannel.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'workspace-1',
          isActive: true,
          archivedAt: null,
        }),
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: 10,
        take: 10,
      }),
    );
    for (const m of [
      compat.timePostsByChannelIds,
      financial.buildChannelFinancialSummaryPreview,
      booking.summariesForChannels,
      trend.summariesForChannels,
      traffic.summariesForChannels,
    ]) {
      expect(m).toHaveBeenCalledTimes(1);
    }
    expect(compat.timePostsByChannelIds).toHaveBeenCalledWith(['c1', 'c2']);
    expect(result.counts).toEqual({ active: 7, archived: 2 });
    expect(result.items.map((i: { id: string }) => i.id)).toEqual(['c1', 'c2']);
  });

  it('maps audience, system bot state and defaults for one channel', async () => {
    const { service } = build([channelRow('c1')]);
    const { items } = await service.findAll('user-1', {});
    const item = items[0] as Record<string, any>;

    expect(item.sourceAccesses).toBeUndefined();
    expect(item.audienceSnapshots).toBeUndefined();
    expect(item.timePosts).toEqual([]);
    expect(item.preview.audience).toEqual(
      expect.objectContaining({
        subscribersCount: 700,
        reactionRate: 5,
        postsWindow: 20,
        dataQualityWarning: null,
      }),
    );
    expect(item.preview.hasPublicationSchedule).toBe(true);
    expect(item.preview.sourcesCount).toBe(1);
    expect(item.preview.canPostMessages).toBe(false);
    expect(item.preview.adAnalysis).toEqual({
      latest: null,
      historyCount: 0,
      metrics: undefined,
    });
    expect(item.preview.financialSummary).toEqual(
      expect.objectContaining({
        kpiStatus: 'unknown',
        kpiLabel: '-',
        totalSpend: 0,
      }),
    );
    expect(item.preview.trafficAttribution).toBeNull();
    expect(item.preview.bookingSchedule).toEqual(
      expect.objectContaining({ futureScheduledTotal: 0, draftTotal: 0 }),
    );
    expect(item.preview.systemBotConnection).toEqual(
      expect.objectContaining({
        botUsername: 'sys_bot',
        requiredPermission: 'POST_MESSAGES',
      }),
    );
  });

  it('returns empty page with counts and skips enrichment', async () => {
    const { service, compat } = build([]);
    const result = await service.findAll('user-1', {});
    expect(result.items).toEqual([]);
    expect(result.counts).toEqual({ active: 7, archived: 2 });
    expect(compat.timePostsByChannelIds).not.toHaveBeenCalled();
  });
  it('applies archived and owned filters to the list and rejects owned=false', async () => {
    const archived = build([channelRow('c1')]);
    await archived.service.findAll('user-1', { archived: true, owned: true });
    expect(archived.prisma.telegramChannel.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workspaceId: 'workspace-1',
          isActive: true,
          archivedAt: { not: null },
          adminLinks: { some: {} },
        },
      }),
    );
    expect(archived.prisma.telegramChannel.count).toHaveBeenCalledTimes(3);

    const external = build([]);
    await expect(
      external.service.findAll('user-1', { owned: false }),
    ).rejects.toThrow('The external channel catalog has been removed.');
    expect(external.prisma.telegramChannel.findMany).not.toHaveBeenCalled();
  });
  it('keeps the query count constant as the page grows (no N+1)', async () => {
    const counts: number[] = [];
    for (const size of [1, 5, 10]) {
      const rows = Array.from({ length: size }, (_, i) => channelRow(`c${i}`));
      const t = build(rows);
      await t.service.findAll('user-1', {});
      const ids = rows.map((r) => r.id);
      expect(t.compat.timePostsByChannelIds).toHaveBeenCalledWith(ids);
      expect(t.trend.summariesForChannels).toHaveBeenCalledTimes(1);
      expect(t.traffic.summariesForChannels).toHaveBeenCalledTimes(1);
      expect(t.booking.summariesForChannels).toHaveBeenCalledTimes(1);
      expect(
        t.financial.buildChannelFinancialSummaryPreview,
      ).toHaveBeenCalledTimes(1);
      counts.push(
        (t.prisma.telegramChannel.findMany as jest.Mock).mock.calls.length +
          (t.prisma.telegramChannel.count as jest.Mock).mock.calls.length,
      );
    }
    expect(counts).toEqual([4, 4, 4]);
  });
});
