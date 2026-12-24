import { NotFoundException } from '@nestjs/common';
import { AdPlacementObservationService } from './ad-placement-observation.service';

describe('AdPlacementObservationService', () => {
  const now = new Date('2026-12-16T10:00:00.000Z');
  let prisma: {
    adCampaign: { findFirst: jest.Mock };
    crossPromotionPlan: { findFirst: jest.Mock };
    adPlacementObservation: Record<
      'count' | 'upsert' | 'updateMany' | 'findMany',
      jest.Mock
    >;
  };
  let service: AdPlacementObservationService;

  beforeEach(() => {
    prisma = {
      adCampaign: { findFirst: jest.fn().mockResolvedValue({ id: 'c' }) },
      crossPromotionPlan: {
        findFirst: jest.fn().mockResolvedValue({ id: 'p' }),
      },
      adPlacementObservation: {
        count: jest.fn().mockResolvedValue(0),
        upsert: jest.fn().mockResolvedValue({ id: 'o' }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    jest.useFakeTimers().setSystemTime(now);
    service = new AdPlacementObservationService(prisma as never);
  });

  afterEach(() => jest.useRealTimers());

  const input = {
    adCampaignId: 'c',
    source: 'PUBLIC_FORWARD' as const,
    observedChannelTgId: '-1001',
    observedMessageId: 7,
    messageDate: new Date('2026-12-15T09:00:00.000Z'),
  };

  it('is idempotent: one upsert keyed by workspace and Telegram message, never a duplicate create', async () => {
    await service.record('w', input);
    await service.record('w', { ...input, source: 'MANUAL_LINK' });
    const [first, second] = prisma.adPlacementObservation.upsert.mock.calls.map(
      (c: any) => c[0],
    );
    expect(first.where).toEqual({
      workspaceId_adCampaignId_observedChannelTgId_observedMessageId: {
        workspaceId: 'w',
        adCampaignId: 'c',
        observedChannelTgId: '-1001',
        observedMessageId: 7,
      },
    });
    expect(second.where).toEqual(first.where);
    expect(first.update).toEqual({
      lastObservedAt: now,
      messageDate: input.messageDate,
      availability: 'AVAILABLE',
    });
    expect(first.update).not.toHaveProperty('source');
    expect(first.create).toMatchObject({
      workspaceId: 'w',
      adCampaignId: 'c',
      source: 'PUBLIC_FORWARD',
      firstObservedAt: now,
      lastObservedAt: now,
    });
  });

  it('stores one row per campaign and message in a stateful store: repeats do not duplicate, another campaign gets its own row', async () => {
    const rows = new Map<string, any>();
    prisma.adPlacementObservation.upsert.mockImplementation(
      async ({ where, create, update }: any) => {
        const k = JSON.stringify(Object.values(where)[0]);
        rows.set(
          k,
          rows.has(k) ? { ...rows.get(k), ...update } : { ...create },
        );
        return rows.get(k);
      },
    );
    await service.record('w', input);
    jest.setSystemTime(new Date('2026-12-16T11:00:00.000Z'));
    await service.record('w', { ...input, source: 'MANUAL_LINK' });
    expect(rows.size).toBe(1);
    expect([...rows.values()][0]).toMatchObject({
      source: 'PUBLIC_FORWARD',
      firstObservedAt: now,
      lastObservedAt: new Date('2026-12-16T11:00:00.000Z'),
    });
    await service.record('w', { ...input, adCampaignId: 'c2' });
    expect(rows.size).toBe(2);
  });

  it('keeps a known message date when a later observation has none', async () => {
    await service.record('w', { ...input, messageDate: undefined });
    expect(
      prisma.adPlacementObservation.upsert.mock.calls[0][0].update,
    ).toEqual({ lastObservedAt: now, availability: 'AVAILABLE' });
  });

  it('refuses a campaign from another workspace and writes nothing', async () => {
    prisma.adCampaign.findFirst.mockResolvedValue(null);
    await expect(service.record('w', input)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.adCampaign.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'c', workspaceId: 'w' } }),
    );
    expect(prisma.adPlacementObservation.upsert).not.toHaveBeenCalled();
  });

  it('marks a message unavailable without deleting it or inventing a zero', async () => {
    await service.markUnavailable('w', '-1001', 7);
    expect(prisma.adPlacementObservation.updateMany).toHaveBeenCalledWith({
      where: {
        workspaceId: 'w',
        observedChannelTgId: '-1001',
        observedMessageId: 7,
      },
      data: { availability: 'UNAVAILABLE', lastObservedAt: now },
    });
  });

  it('distinguishes unknown coverage from a missing or foreign campaign', async () => {
    await expect(
      service.list('w', { adCampaignId: 'c' }),
    ).resolves.toMatchObject({
      coverage: 'UNKNOWN',
      items: [],
    });
    prisma.adCampaign.findFirst.mockResolvedValue(null);
    await expect(
      service.list('other', { adCampaignId: 'c' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.adCampaign.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { workspaceId: 'other', id: 'c' } }),
    );
    expect(prisma.adPlacementObservation.findMany).toHaveBeenCalledTimes(1);
  });

  it('pages only observed messages and preserves unavailable evidence without guessing a date', async () => {
    prisma.adPlacementObservation.count.mockResolvedValue(2);
    prisma.adPlacementObservation.findMany.mockResolvedValue([
      {
        id: 'm',
        observedChannelTgId: '-1002',
        observedMessageId: 3,
        messageDate: null,
        firstObservedAt: now,
        lastObservedAt: now,
        source: 'SEARCH',
        availability: 'UNAVAILABLE',
      },
    ]);
    const result = await service.list(
      'w',
      { adCampaignId: 'c' },
      {
        page: 2,
        pageSize: 1,
      },
    );
    expect(result).toMatchObject({
      coverage: 'UNKNOWN',
      pagination: { totalItems: 2, page: 2, hasNextPage: false },
      items: [
        {
          observedChannelTgId: '-1002',
          observedMessageId: 3,
          source: 'SEARCH',
          availability: 'UNAVAILABLE',
          messageDate: null,
          lastObservedAt: '2026-12-16T10:00:00.000Z',
        },
      ],
    });
    expect(prisma.adPlacementObservation.count).toHaveBeenCalledWith({
      where: { workspaceId: 'w', adCampaignId: 'c' },
    });
    expect(prisma.adPlacementObservation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 1, take: 1 }),
    );
  });

  it('lists a campaign only within its workspace, newest message first', async () => {
    await service.list('w', { adCampaignId: 'c' });
    expect(prisma.adPlacementObservation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workspaceId: 'w', adCampaignId: 'c' },
        orderBy: [
          { messageDate: { sort: 'desc', nulls: 'last' } },
          { id: 'asc' },
        ],
      }),
    );
  });

  it('rewrites only saved posts whose channel name really changed', async () => {
    await service.refreshChannel('w', '-1001', {
      observedChannelTitle: 'News',
      observedChannelUsername: null,
    });
    expect(prisma.adPlacementObservation.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.adPlacementObservation.updateMany).toHaveBeenCalledWith({
      where: {
        workspaceId: 'w',
        observedChannelTgId: '-1001',
        OR: [
          { observedChannelTitle: null },
          { observedChannelTitle: { not: 'News' } },
          { observedChannelUsername: { not: null } },
        ],
      },
      data: { observedChannelTitle: 'News', observedChannelUsername: null },
    });
  });

  it('takes a username away from the channel that lost it to the one just read', async () => {
    await service.refreshChannel('w', '-1002', {
      observedChannelTitle: 'Other',
      observedChannelUsername: 'news',
    });
    expect(prisma.adPlacementObservation.updateMany).toHaveBeenCalledWith({
      where: {
        workspaceId: 'w',
        observedChannelTgId: { not: '-1002' },
        observedChannelUsername: { equals: 'news', mode: 'insensitive' },
      },
      data: { observedChannelUsername: null },
    });
  });

  it('stores and lists evidence of an exchange plan within its workspace', async () => {
    await service.record('w', {
      crossPromotionPlanId: 'p',
      source: 'SEARCH',
      observedChannelTgId: '-1001',
      observedMessageId: 7,
    });
    const [upsert] = prisma.adPlacementObservation.upsert.mock.calls[0] as [
      { where: unknown; create: Record<string, unknown> },
    ];
    expect(upsert.where).toEqual({
      workspaceId_crossPromotionPlanId_observedChannelTgId_observedMessageId: {
        workspaceId: 'w',
        crossPromotionPlanId: 'p',
        observedChannelTgId: '-1001',
        observedMessageId: 7,
      },
    });
    expect(upsert.create).toMatchObject({ crossPromotionPlanId: 'p' });
    expect(upsert.create).not.toHaveProperty('adCampaignId');
    await service.list('w', { crossPromotionPlanId: 'p' });
    expect(prisma.adPlacementObservation.count).toHaveBeenCalledWith({
      where: { workspaceId: 'w', crossPromotionPlanId: 'p' },
    });
    prisma.crossPromotionPlan.findFirst.mockResolvedValue(null);
    await expect(
      service.list('other', { crossPromotionPlanId: 'p' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
