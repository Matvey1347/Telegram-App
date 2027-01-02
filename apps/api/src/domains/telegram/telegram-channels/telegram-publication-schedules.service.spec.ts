import { Prisma } from '@prisma/client';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { TelegramPublicationSchedulesController } from './telegram-publication-schedules.controller';
import { TelegramPublicationSchedulesService } from './telegram-publication-schedules.service';

describe('TelegramPublicationSchedulesService', () => {
  const prisma: any = {
    workspace: { findUnique: jest.fn() },
    telegramChannel: { findFirst: jest.fn(), findMany: jest.fn() },
    telegramChannelPublicationScheduleAssignment: { findMany: jest.fn() },
    telegramPublicationSchedule: { findFirst: jest.fn() },
    telegramManagedPost: { findMany: jest.fn().mockResolvedValue([]) },
    telegramPost: { findMany: jest.fn().mockResolvedValue([]) },
    telegramAdSalePlacement: { findMany: jest.fn().mockResolvedValue([]) },
    crossPromotionPlan: { findMany: jest.fn().mockResolvedValue([]) },
    icon: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const workspace: any = {
    resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
  };
  const currencyConversion: any = { prepareHistoricalRateSources: jest.fn() };
  const service = new TelegramPublicationSchedulesService(prisma, workspace, currencyConversion);

  beforeEach(() => jest.clearAllMocks());

  it('preserves optional content and clears the flag for advertising', () => {
    const slots = (service as any).slotsForPersistence([
      { title: 'Optional', kind: 'CONTENT', time: '12:00', isOptional: true },
      { title: 'Ad', kind: 'AD', time: '13:00', isOptional: true },
      { title: 'Existing', kind: 'CONTENT', time: '14:00' },
    ], 'UTC');
    expect(slots.map((slot: any) => slot.isOptional)).toEqual([true, false, false]);
  });

  it('keeps the VP mark only for advertising and leaves it alone when a page does not send it', () => {
    const slots = (service as any).slotsForPersistence([
      { title: 'VP', kind: 'AD', time: '14:10', isForVp: true },
      { title: 'Content', kind: 'CONTENT', time: '12:00', isForVp: true },
      { title: 'Opened before the release', kind: 'AD', time: '18:10' },
    ], 'UTC');
    expect(slots.map((slot: any) => slot.isForVp)).toEqual([true, false, undefined]);
  });

  it('rejects SUBSET assignments without selected slots', async () => {
    prisma.telegramChannel.findFirst.mockResolvedValue({ id: 'channel-1' });
    prisma.telegramPublicationSchedule.findFirst.mockResolvedValue({
      id: 'schedule-1',
      slots: [{ id: 'slot-1' }],
    });
    await expect(
      service.assign('user-1', 'channel-1', {
        scheduleId: 'schedule-1',
        selectionMode: 'SUBSET',
        selectedSlotIds: [],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('keeps publication slots at the same local time across a DST boundary', async () => {
    prisma.workspace.findUnique.mockResolvedValue({
      timezone: 'Europe/Warsaw',
    });
    jest.spyOn(service, 'assignment').mockResolvedValue({
      id: 'assignment-1',
      channelId: 'channel-1',
      scheduleId: 'schedule-1',
      selectionMode: 'FULL',
      selectedSlotIds: [],
      updatedAt: '',
      schedule: {
        id: 'schedule-1',
        name: 'Main',
        iconId: null,
        iconPresentation: null,
        timezone: 'Europe/Warsaw',
        isDefault: true,
        assignedChannelsCount: 1,
        assignedChannelIds: ['channel-1'],
        createdAt: '',
        updatedAt: '',
        slots: [
          {
            id: 'morning',
            scheduleId: 'schedule-1',
            title: 'Morning',
            kind: 'CONTENT',
            time: '09:00',
            position: 0,
            isActive: true,
            isOptional: true,
            isForVp: false,
            iconPresentation: null,
          },
        ],
      },
    });
    prisma.telegramManagedPost.findMany.mockResolvedValueOnce([
      {
        id: 'post-1',
        title: 'Already planned',
        status: 'SCHEDULED',
        publicationSlotId: 'morning',
        scheduledAt: new Date('2026-10-24T07:00:00.000Z'),
        publishedAt: null,
      },
    ]);
    const rows = await service.occurrences('user-1', 'channel-1', {
      from: '2026-10-24T00:00:00.000Z',
      to: '2026-10-27T00:00:00.000Z',
    });
    expect(rows).toEqual([
      expect.objectContaining({
        slotId: 'morning',
        isOptional: true,
        scheduledAt: '2026-10-24T07:00:00.000Z',
        state: 'OCCUPIED',
        postTitle: 'Already planned',
      }),
      expect.objectContaining({
        slotId: 'morning',
        scheduledAt: '2026-10-25T08:00:00.000Z',
      }),
      expect.objectContaining({
        slotId: 'morning',
        scheduledAt: '2026-10-26T08:00:00.000Z',
      }),
    ]);
  });

  it('batches occurrences, isolates channel reservations, and preserves empty channel entries', async () => {
    prisma.telegramChannel.findMany.mockResolvedValue([
      { id: 'channel-1' },
      { id: 'channel-2' },
      { id: 'channel-3' },
    ]);
    prisma.workspace.findUnique.mockResolvedValue({
      timezone: 'Europe/Warsaw',
    });
    const slot = {
      id: 'ad-1',
      title: 'Ads',
      kind: 'AD',
      time: '07:00',
      isActive: true,
      isForVp: true,
    };
    prisma.telegramChannelPublicationScheduleAssignment.findMany.mockResolvedValue(
      [
        {
          channelId: 'channel-1',
          selectionMode: 'FULL',
          selectedSlots: [],
          schedule: { slots: [slot] },
        },
        {
          channelId: 'channel-2',
          selectionMode: 'SUBSET',
          selectedSlots: [{ slotId: 'ad-1' }],
          schedule: { slots: [slot] },
        },
      ],
    );
    prisma.telegramManagedPost.findMany.mockResolvedValue([
      {
        id: 'post-1',
        title: 'Booked',
        telegramChannelId: 'channel-1',
        publicationSlotId: 'ad-1',
        scheduledAt: new Date('2026-10-24T05:00:00.000Z'),
        publishedAt: null,
      },
    ]);
    // Sold, but its post is not written yet.
    prisma.telegramAdSalePlacement.findMany.mockResolvedValue([
      {
        telegramChannelId: 'channel-2',
        scheduledAt: new Date('2026-10-24T05:00:00.000Z'),
      },
    ]);

    const query = {
      channelIds: 'channel-1,channel-2,channel-3',
      from: '2026-10-24T00:00:00.000Z',
      to: '2026-10-26T00:00:00.000Z',
    };
    const read = (...permissionKeys: string[]) =>
      new TelegramPublicationSchedulesController(service, {
        context: () =>
          Promise.resolve({
            featureIds: ['channels', 'adSales.sales'],
            permissionKeys,
            isOwner: false,
          }),
      } as never).occurrences({ sub: 'user-1' } as never, query);
    // Everybody sees that the ad slot is taken; that a sale took it, only those who may see the sales.
    const hidden = [
      await read('channels.view'),
      await read('adSales.sales.view', 'adSales.sales.editOwn'),
    ];
    expect(JSON.stringify(hidden)).not.toContain('adSold');
    for (const answer of hidden)
      expect(answer['channel-2']?.[0]).toMatchObject({
        state: 'OCCUPIED',
        postId: null,
        postTitle: null,
      });
    prisma.telegramManagedPost.findMany.mockClear();

    const rows = await read('adSales.sales.view', 'adSales.sales.editAny');
    expect(rows['channel-1']).toEqual([
      expect.objectContaining({
        scheduledAt: '2026-10-24T05:00:00.000Z',
        state: 'OCCUPIED',
        postId: 'post-1',
        forVp: true,
      }),
      expect.objectContaining({ scheduledAt: '2026-10-25T06:00:00.000Z' }),
    ]);
    expect(rows['channel-2']?.map((row) => row.adSold)).toEqual([
      true,
      undefined,
    ]);
    expect(rows['channel-2']?.[0]?.postId).toBeNull();
    expect(rows['channel-3']).toEqual([]);
    expect(prisma.telegramManagedPost.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.telegramManagedPost.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'workspace-1',
          telegramChannelId: { in: ['channel-1', 'channel-2', 'channel-3'] },
        }),
      }),
    );
  });

  it('marks an ad slot sold without a post as occupied, telling nothing about the sale', async () => {
    prisma.telegramChannel.findMany.mockResolvedValue([
      { id: 'channel-1' },
      { id: 'channel-2' },
    ]);
    prisma.workspace.findUnique.mockResolvedValue({ timezone: 'UTC' });
    const slot = (id: string, kind: string, time: string) => ({
      id,
      title: id,
      kind,
      time,
      isActive: true,
    });
    const schedule = {
      slots: [
        slot('ad', 'AD', '12:00'),
        slot('free-ad', 'AD', '15:00'),
        slot('content', 'CONTENT', '12:00'),
      ],
    };
    prisma.telegramChannelPublicationScheduleAssignment.findMany.mockResolvedValue(
      ['channel-1', 'channel-2'].map((channelId) => ({
        channelId,
        selectionMode: 'FULL',
        selectedSlots: [],
        schedule,
      })),
    );
    prisma.telegramManagedPost.findMany.mockResolvedValue([]);
    prisma.telegramAdSalePlacement.findMany.mockResolvedValueOnce([
      {
        telegramChannelId: 'channel-1',
        scheduledAt: new Date('2099-10-24T12:00:00.000Z'),
      },
    ]);

    const rows = await service.occurrencesByChannels('user-1', {
      channelIds: 'channel-1,channel-2',
      from: '2099-10-24T00:00:00.000Z',
      to: '2099-10-25T00:00:00.000Z',
    });
    const states = (channelId: string) =>
      Object.fromEntries(
        rows[channelId]!.map((row) => [row.slotId, row.state]),
      );

    // The autopilot reads content slots from the same answer: a sale must not close them.
    expect(states('channel-1')).toEqual({
      ad: 'OCCUPIED',
      'free-ad': 'AVAILABLE',
      content: 'AVAILABLE',
    });
    expect(states('channel-2')).toEqual({
      ad: 'AVAILABLE',
      'free-ad': 'AVAILABLE',
      content: 'AVAILABLE',
    });
    expect(
      rows['channel-1']!.find((row) => row.slotId === 'ad'),
    ).toMatchObject({ postId: null, postTitle: null });
    expect(prisma.telegramAdSalePlacement.findMany).toHaveBeenCalledWith({
      where: {
        workspaceId: 'workspace-1',
        telegramChannelId: { in: ['channel-1', 'channel-2'] },
        status: { in: ['RESERVED', 'SCHEDULED', 'PUBLISHED', 'COMPLETED'] },
        deletedAt: null,
        scheduledAt: {
          gte: new Date('2099-10-24T00:00:00.000Z'),
          lt: new Date('2099-10-25T00:00:00.000Z'),
        },
      },
      select: { telegramChannelId: true, scheduledAt: true },
    });
  });

  it('marks a slot occupied by a legacy/custom publication at the same time', async () => {
    prisma.telegramChannel.findMany.mockResolvedValue([{ id: 'channel-1' }]);
    prisma.workspace.findUnique.mockResolvedValue({
      timezone: 'Europe/Warsaw',
    });
    const slot = {
      id: 'ad-1',
      title: 'Ads',
      kind: 'AD',
      time: '07:10',
      isActive: true,
    };
    prisma.telegramChannelPublicationScheduleAssignment.findMany.mockResolvedValue(
      [
        {
          channelId: 'channel-1',
          selectionMode: 'FULL',
          selectedSlots: [],
          schedule: { slots: [slot] },
        },
      ],
    );
    prisma.telegramManagedPost.findMany.mockResolvedValue([
      {
        id: 'legacy-post',
        title: 'Scheduled without a slot',
        telegramChannelId: 'channel-1',
        publicationSlotId: null,
        scheduledAt: new Date('2026-10-24T05:10:00.000Z'),
        publishedAt: null,
      },
    ]);

    const rows = await service.occurrencesByChannels('user-1', {
      channelIds: 'channel-1',
      from: '2026-10-24T00:00:00.000Z',
      to: '2026-10-25T00:00:00.000Z',
    });

    expect(rows['channel-1']).toEqual([
      expect.objectContaining({
        time: '07:10',
        state: 'OCCUPIED',
        postId: 'legacy-post',
      }),
    ]);
    expect(prisma.telegramManagedPost.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.not.objectContaining({
          publicationSlotId: expect.anything(),
        }),
      }),
    );
  });

  it('includes booked ads with their advertiser avatar and deal value in the selected currency', async () => {
    const occurrencesSpy = jest.spyOn(service, 'occurrencesByChannels');
    const createdAt = new Date('2026-10-23T12:00:00.000Z');
    currencyConversion.prepareHistoricalRateSources.mockResolvedValue(new Map([
      [createdAt.toISOString(), { getRate: jest.fn().mockResolvedValue(4) }],
    ]));
    prisma.telegramChannelPublicationScheduleAssignment.findMany.mockResolvedValue(
      [{ channelId: 'channel-1', selectionMode: 'FULL', selectedSlots: [] }],
    );
    prisma.telegramPublicationSchedule.findFirst.mockResolvedValue({
      id: 'schedule-1',
      workspace: { timezone: 'UTC', primaryCurrency: 'PLN' },
      slots: [],
    });
    prisma.telegramManagedPost.findMany.mockResolvedValue([]);
    prisma.telegramAdSalePlacement.findMany.mockResolvedValue([
      {
        id: 'placement-1',
        telegramAdSaleId: 'sale-1',
        telegramChannelId: 'channel-1',
        scheduledAt: new Date('2026-10-24T07:10:00.000Z'),
        agreedPrice: new Prisma.Decimal('120.25'),
        currency: 'USD',
        sale: {
          title: 'Autumn launch',
          createdAt,
          settlementCurrency: 'USD',
          externalAgreedAmount: null,
          financeSkipped: false,
          placements: [
            { agreedPrice: new Prisma.Decimal('120.25'), currency: 'USD' },
            { agreedPrice: new Prisma.Decimal('40.50'), currency: 'USD' },
          ],
          advertiserName: 'Advertiser',
          advertiser: {
            avatarIcon: null,
            crmPeers: [{ photoUrl: 'https://example.com/avatar.jpg' }],
          },
        },
      },
    ]);

    const calendar = await service.calendar('user-1', {
      scheduleId: 'schedule-1',
      from: '2026-10-24T00:00:00.000Z',
      to: '2026-10-25T00:00:00.000Z',
    });
    expect(calendar.events).toEqual([
      expect.objectContaining({
        kind: 'AD',
        adSaleId: 'sale-1',
        dealAmount: { amount: '643', currency: 'PLN' },
        placementAmount: { amount: '481', currency: 'PLN' },
        avatarUrl: 'https://example.com/avatar.jpg',
      }),
    ]);
    expect(prisma.telegramAdSalePlacement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'workspace-1',
          telegramChannelId: { in: ['channel-1'] },
          scheduledAt: {
            gte: new Date('2026-10-24T00:00:00.000Z'),
            lt: new Date('2026-10-25T00:00:00.000Z'),
          },
          status: { notIn: ['DRAFT', 'CANCELLED'] },
        }),
      }),
    );
    expect(occurrencesSpy).not.toHaveBeenCalled();
    occurrencesSpy.mockRestore();
  });

  it('does not present an unpaid leads deal without a count as zero money', async () => {
    const createdAt = new Date('2026-10-23T12:00:00.000Z');
    prisma.telegramChannelPublicationScheduleAssignment.findMany.mockResolvedValue([{ channelId: 'channel-1', selectionMode: 'FULL', selectedSlots: [] }]);
    prisma.telegramPublicationSchedule.findFirst.mockResolvedValue({ id: 'schedule-1', workspace: { timezone: 'UTC', primaryCurrency: 'UAH' }, slots: [] });
    prisma.telegramManagedPost.findMany.mockResolvedValue([]);
    const zero = new Prisma.Decimal(0);
    const sale = { dealKind: 'LEADS', leadCount: null, title: null, createdAt, settlementCurrency: 'UAH', externalAgreedAmount: null, financeSkipped: false, advertiserName: 'Advertiser', advertiser: null, placements: [{ agreedPrice: zero, currency: 'UAH' }] };
    prisma.telegramAdSalePlacement.findMany.mockResolvedValue([{ id: 'p1', telegramAdSaleId: 'sale-1', telegramChannelId: 'channel-1', scheduledAt: new Date('2026-10-24T07:10:00.000Z'), agreedPrice: zero, currency: 'UAH', sale }]);
    const calendar = await service.calendar('user-1', { scheduleId: 'schedule-1', from: '2026-10-24T00:00:00.000Z', to: '2026-10-25T00:00:00.000Z' });
    expect(calendar.events[0]).toMatchObject({ amountUnspecified: true, dealAmount: undefined, placementAmount: undefined });
  });

  it('prices each ad tile of a multi-channel sale by its own placement, not the whole deal', async () => {
    const createdAt = new Date('2026-10-23T12:00:00.000Z');
    currencyConversion.prepareHistoricalRateSources.mockResolvedValue(new Map([
      [createdAt.toISOString(), { getRate: jest.fn().mockResolvedValue(1) }],
    ]));
    prisma.telegramChannelPublicationScheduleAssignment.findMany.mockResolvedValue([
      { channelId: 'channel-1', selectionMode: 'FULL', selectedSlots: [] },
      { channelId: 'channel-2', selectionMode: 'FULL', selectedSlots: [] },
    ]);
    prisma.telegramPublicationSchedule.findFirst.mockResolvedValue({
      id: 'schedule-1',
      workspace: { timezone: 'UTC', primaryCurrency: 'UAH' },
      slots: [],
    });
    prisma.telegramManagedPost.findMany.mockResolvedValue([]);
    const sale = {
      title: null, createdAt, settlementCurrency: 'UAH', externalAgreedAmount: null,
      financeSkipped: false, advertiserName: 'Advertiser', advertiser: null,
      placements: [
        { agreedPrice: new Prisma.Decimal('16.89'), currency: 'UAH' },
        { agreedPrice: new Prisma.Decimal('109.11'), currency: 'UAH' },
      ],
    };
    prisma.telegramAdSalePlacement.findMany.mockResolvedValue([
      { id: 'p1', updatedAt: createdAt, telegramAdSaleId: 'sale-1', telegramChannelId: 'channel-1', scheduledAt: new Date('2026-10-24T07:10:00.000Z'), agreedPrice: new Prisma.Decimal('16.89'), currency: 'UAH', sale },
      { id: 'p2', telegramAdSaleId: 'sale-1', telegramChannelId: 'channel-2', scheduledAt: new Date('2026-10-24T07:10:00.000Z'), agreedPrice: new Prisma.Decimal('109.11'), currency: 'UAH', sale },
    ]);

    const calendar = await service.calendar('user-1', {
      scheduleId: 'schedule-1',
      from: '2026-10-24T00:00:00.000Z',
      to: '2026-10-25T00:00:00.000Z',
    });
    const ads = calendar.events.filter((event) => event.kind === 'AD');
    expect(ads.find(e => e.id === 'p1')?.placementUpdatedAt).toBe(createdAt.toISOString());
    expect(ads.map((event) => event.placementAmount?.amount).sort()).toEqual(['109.11', '16.89']);
    expect(ads.every((event) => event.dealAmount?.amount === '126')).toBe(true);
  });

  it('shares a deal priced only as a whole between its live placements instead of showing zero or repeating it', async () => {
    const createdAt = new Date('2026-10-23T12:00:00.000Z');
    currencyConversion.prepareHistoricalRateSources.mockResolvedValue(new Map([
      [createdAt.toISOString(), { getRate: jest.fn().mockResolvedValue(1) }],
    ]));
    prisma.telegramChannelPublicationScheduleAssignment.findMany.mockResolvedValue([{ channelId: 'channel-1', selectionMode: 'FULL', selectedSlots: [] }]);
    prisma.telegramPublicationSchedule.findFirst.mockResolvedValue({ id: 'schedule-1', workspace: { timezone: 'UTC', primaryCurrency: 'USD' }, slots: [] });
    prisma.telegramManagedPost.findMany.mockResolvedValue([]);
    const zero = new Prisma.Decimal(0);
    const read = async (ids: string[]) => {
      const sale = {
        dealKind: 'PLACEMENT', leadCount: null, title: null, createdAt, settlementCurrency: 'USD', externalAgreedAmount: new Prisma.Decimal(100),
        financeSkipped: false, advertiserName: 'Advertiser', advertiser: null,
        placements: [...ids, 'cancelled'].map((id) => ({ id, status: id === 'cancelled' ? 'CANCELLED' : 'RESERVED', agreedPrice: zero, currency: 'USD' })),
      };
      prisma.telegramAdSalePlacement.findMany.mockResolvedValue(ids.map((id, hour) => ({
        id, telegramAdSaleId: 'sale-1', telegramChannelId: 'channel-1', scheduledAt: new Date(Date.UTC(2026, 9, 24, 7 + hour)), agreedPrice: zero, currency: 'USD', sale,
      })));
      const { events } = await service.calendar('user-1', { scheduleId: 'schedule-1', from: '2026-10-24T00:00:00.000Z', to: '2026-10-25T00:00:00.000Z' });
      expect(events.every((event) => event.dealAmount?.amount === '100')).toBe(true);
      return events.map((event) => event.placementAmount);
    };
    expect(await read(['p1'])).toEqual([{ amount: '100', currency: 'USD' }]);
    expect((await read(['p1', 'p2', 'p3'])).map((money) => money?.amount)).toEqual(['33.34', '33.33', '33.33']);
  });

  it('resolves the default calendar schedule without waiting for a schedule id', async () => {
    prisma.telegramAdSalePlacement.findMany.mockResolvedValue([]);
    prisma.crossPromotionPlan.findMany.mockResolvedValue([]);
    prisma.telegramPublicationSchedule.findFirst.mockResolvedValue({
      id: 'default-schedule',
      workspace: { timezone: 'UTC' },
      slots: [
        { id: 'ad-1010', title: 'Ad slot', kind: 'AD', time: '10:10' },
      ],
      channelAssignments: [
        {
          channelId: 'channel-1',
          selectionMode: 'FULL',
          selectedSlots: [],
        },
      ],
    });

    const calendar = await service.calendar('user-1', {
      from: '2026-10-24T00:00:00.000Z',
      to: '2026-10-25T00:00:00.000Z',
    });

    expect(calendar).toMatchObject({
      scheduleId: 'default-schedule',
      channelIds: ['channel-1'],
      occurrencesByChannel: {
        'channel-1': [
          expect.objectContaining({
            slotId: 'ad-1010',
            title: 'Ad slot',
            time: '10:10',
          }),
        ],
      },
      events: [],
    });
    expect(prisma.telegramPublicationSchedule.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workspaceId: 'workspace-1' },
        orderBy: [
          { isDefault: 'desc' },
          { channelAssignments: { _count: 'desc' } },
          { createdAt: 'asc' },
        ],
      }),
    );
    expect(
      prisma.telegramChannelPublicationScheduleAssignment.findMany,
    ).not.toHaveBeenCalled();
  });

  it('shows a multi-day VP with the views of every day, even those outside the visible range', async () => {
    prisma.telegramChannelPublicationScheduleAssignment.findMany.mockResolvedValue([
      { channelId: 'channel-1', selectionMode: 'FULL', selectedSlots: [] },
    ]);
    prisma.telegramPublicationSchedule.findFirst.mockResolvedValue({
      id: 'schedule-1', workspace: { timezone: 'UTC' }, slots: [],
    });
    prisma.telegramAdSalePlacement.findMany.mockResolvedValue([]);
    prisma.crossPromotionPlan.findMany.mockResolvedValue([{
      id: 'vp-2', title: 'Two days', advertiser: null,
      scheduledAt: new Date('2020-01-01T10:00:00Z'),
      publisherChannelIds: ['channel-1'],
      publicationPost: { publisherPublications: [{ id: 'pub-1', placements: [
        { telegramChannelId: 'channel-1', scheduledAt: '2020-01-01T10:00:00Z' },
        { telegramChannelId: 'channel-1', scheduledAt: '2020-01-03T10:00:00Z' },
      ] }] },
      placementPostIds: [
        { publicationId: 'pub-1', telegramChannelId: 'channel-1', managedPostId: 'm1' },
        { publicationId: 'pub-1', telegramChannelId: 'channel-1', managedPostId: 'm2' },
      ],
    }]);
    prisma.telegramManagedPost.findMany.mockResolvedValue([
      { id: 'm1', telegramChannelId: 'channel-1', telegramMessageIds: ['a'], scheduledAt: new Date('2020-01-01T10:00:00Z') },
      { id: 'm2', telegramChannelId: 'channel-1', telegramMessageIds: ['b'], scheduledAt: new Date('2020-01-03T10:00:00Z') },
    ]);
    prisma.telegramPost.findMany.mockResolvedValue([
      { telegramChannelId: 'channel-1', telegramMessageId: 'a', viewsCount: 100, performance: { views72h: 100 } },
      { telegramChannelId: 'channel-1', telegramMessageId: 'b', viewsCount: 250, performance: null },
    ]);
    const calendar = await service.calendar('user-1', {
      scheduleId: 'schedule-1', from: '2020-01-01T00:00:00Z', to: '2020-01-02T00:00:00Z',
    });
    expect(calendar.events).toHaveLength(1);
    expect(calendar.events[0].observedViews).toBe(350);
    expect(calendar.events[0].crossPromotionDay).toEqual({ index: 1, count: 2 });

    const week = await service.calendar('user-1', {
      scheduleId: 'schedule-1', from: '2020-01-01T00:00:00Z', to: '2020-01-08T00:00:00Z',
    });
    // Both days of one publication stay separate tiles, numbered and with the same total.
    expect(week.events.map((event) => event.crossPromotionDay)).toEqual([{ index: 1, count: 2 }, { index: 2, count: 2 }]);
    expect(week.events.map((event) => event.observedViews)).toEqual([350, 350]);
  });

  describe('VP calendar totals', () => {
    const setup = (opts: { timezone?: string; publications: unknown[]; links: unknown[]; managed: unknown[]; posts: unknown }) => {
      prisma.telegramChannelPublicationScheduleAssignment.findMany.mockResolvedValue([
        { channelId: 'channel-1', selectionMode: 'FULL', selectedSlots: [] },
      ]);
      prisma.telegramPublicationSchedule.findFirst.mockResolvedValue({
        id: 'schedule-1', workspace: { timezone: opts.timezone ?? 'UTC' }, slots: [],
      });
      prisma.telegramAdSalePlacement.findMany.mockResolvedValue([]);
      prisma.crossPromotionPlan.findMany.mockResolvedValue([{
        id: 'vp-3', title: 'VP', advertiser: null, scheduledAt: new Date('2020-01-01T10:00:00Z'),
        publisherChannelIds: ['channel-1'],
        publicationPost: { publisherPublications: opts.publications },
        placementPostIds: opts.links,
      }]);
      prisma.telegramManagedPost.findMany.mockResolvedValue(opts.managed);
      prisma.telegramPost.findMany.mockImplementation(opts.posts as never);
    };
    const week = { scheduleId: 'schedule-1', from: '2019-12-31T00:00:00Z', to: '2020-01-08T00:00:00Z' };

    it('recovers a placement without a message id like the list, ignoring a stranger with the same text', async () => {
      setup({
        publications: [{ id: 'pub-1', post: { text: 'Ad' }, placements: [
          { telegramChannelId: 'channel-1', scheduledAt: '2020-01-01T10:00:00Z' },
          { telegramChannelId: 'channel-1', scheduledAt: '2020-01-03T10:00:00Z' },
        ] }],
        links: [
          { publicationId: 'pub-1', telegramChannelId: 'channel-1', managedPostId: 'm1' },
          { publicationId: 'pub-1', telegramChannelId: 'channel-1', managedPostId: 'm2' },
        ],
        managed: [
          { id: 'm1', telegramChannelId: 'channel-1', telegramMessageIds: ['a'], scheduledAt: new Date('2020-01-01T10:00:00Z') },
          { id: 'm2', telegramChannelId: 'channel-1', telegramMessageIds: [], scheduledAt: null },
        ],
        posts: ({ where }: { where: { OR: Array<{ text?: string }> } }) => Promise.resolve(where.OR[0]?.text
          ? [
            { telegramChannelId: 'channel-1', telegramMessageId: 'r', text: 'Ad', postDate: new Date('2020-01-03T10:05:00Z'), viewsCount: 800, performance: null },
            { telegramChannelId: 'channel-1', telegramMessageId: 's', text: 'Ad', postDate: new Date('2020-01-01T10:30:00Z'), viewsCount: 5000, performance: null },
          ]
          : [{ telegramChannelId: 'channel-1', telegramMessageId: 'a', viewsCount: 1500, performance: { views72h: 1000 } }]),
      });
      const calendar = await service.calendar('user-1', week);
      expect(calendar.events.map((event) => event.observedViews)).toEqual([1800, 1800]);
    });

    it('numbers VP days by the workspace local date, not the UTC date', async () => {
      setup({
        timezone: 'Europe/Warsaw',
        publications: [{ id: 'pub-1', post: { text: 'Ad' }, placements: [
          { telegramChannelId: 'channel-1', scheduledAt: '2020-01-01T22:30:00Z' },
          { telegramChannelId: 'channel-1', scheduledAt: '2020-01-01T23:30:00Z' },
        ] }],
        links: [], managed: [], posts: () => Promise.resolve([]),
      });
      const calendar = await service.calendar('user-1', week);
      expect(calendar.events.map((event) => event.crossPromotionDay)).toEqual([{ index: 1, count: 2 }, { index: 2, count: 2 }]);
    });

    it('counts one message once per VP even when two publications link it', async () => {
      setup({
        publications: [
          { id: 'pub-1', post: { text: 'Ad' }, placements: [{ telegramChannelId: 'channel-1', scheduledAt: '2020-01-01T10:00:00Z' }] },
          { id: 'pub-2', post: { text: 'Ad' }, placements: [{ telegramChannelId: 'channel-1', scheduledAt: '2020-01-01T12:00:00Z' }] },
        ],
        links: [
          { publicationId: 'pub-1', telegramChannelId: 'channel-1', managedPostId: 'm1' },
          { publicationId: 'pub-2', telegramChannelId: 'channel-1', managedPostId: 'm2' },
        ],
        managed: [
          { id: 'm1', telegramChannelId: 'channel-1', telegramMessageIds: ['a'], scheduledAt: new Date('2020-01-01T10:00:00Z') },
          { id: 'm2', telegramChannelId: 'channel-1', telegramMessageIds: ['a'], scheduledAt: new Date('2020-01-01T12:00:00Z') },
        ],
        posts: () => Promise.resolve([{ telegramChannelId: 'channel-1', telegramMessageId: 'a', viewsCount: 100, performance: null }]),
      });
      const calendar = await service.calendar('user-1', week);
      expect(calendar.events.map((event) => event.observedViews)).toEqual([100, 100]);
    });
  });

  it('sums observed VP placements once, using the maximum album message and preserving unknown', async () => {
    prisma.telegramChannelPublicationScheduleAssignment.findMany.mockResolvedValue([
      { channelId: 'channel-1', selectionMode: 'FULL', selectedSlots: [] },
      { channelId: 'channel-2', selectionMode: 'FULL', selectedSlots: [] },
    ]);
    prisma.telegramPublicationSchedule.findFirst.mockResolvedValue({
      id: 'schedule-1', workspace: { timezone: 'UTC' }, slots: [],
    });
    prisma.telegramAdSalePlacement.findMany.mockResolvedValue([]);
    prisma.crossPromotionPlan.findMany.mockResolvedValue([{
      id: 'vp-1', title: 'Promotion', advertiser: null,
      scheduledAt: new Date('2020-01-01T10:00:00Z'),
      publisherChannelIds: ['channel-1', 'channel-2'],
      publicationPost: { publisherPublications: [{ id: 'pub-1', placements: [
        { telegramChannelId: 'channel-1', scheduledAt: '2020-01-01T10:00:00Z' },
        { telegramChannelId: 'channel-2', scheduledAt: '2020-01-01T11:00:00Z' },
      ] }, { id: 'pub-2', placements: [
        { telegramChannelId: 'channel-1', scheduledAt: '2020-01-01T12:00:00Z' },
      ] }] },
      placementPostIds: [
        { publicationId: 'pub-1', telegramChannelId: 'channel-1', managedPostId: 'm1' },
        { publicationId: 'pub-1', telegramChannelId: 'channel-2', managedPostId: 'm2' },
        { publicationId: 'pub-2', telegramChannelId: 'channel-1', managedPostId: 'm3' },
      ],
    }]);
    prisma.telegramManagedPost.findMany.mockResolvedValue([
      { id: 'm1', telegramChannelId: 'channel-1', telegramMessageIds: ['a', 'b'], scheduledAt: null },
      { id: 'm2', telegramChannelId: 'channel-2', telegramMessageIds: ['c'], scheduledAt: new Date('2020-01-01T11:00:00Z') },
      { id: 'm3', telegramChannelId: 'channel-1', telegramMessageIds: ['d'], scheduledAt: new Date('2020-01-01T12:00:00Z') },
    ]);
    prisma.telegramPost.findMany.mockResolvedValue([
      { telegramChannelId: 'channel-1', telegramMessageId: 'a', viewsCount: 1200, performance: { views72h: 1200 } },
      { telegramChannelId: 'channel-1', telegramMessageId: 'b', viewsCount: 1100 },
      { telegramChannelId: 'channel-2', telegramMessageId: 'c', viewsCount: 300 },
      { telegramChannelId: 'channel-1', telegramMessageId: 'd', viewsCount: null },
    ]);
    const calendar = await service.calendar('user-1', {
      scheduleId: 'schedule-1', from: '2020-01-01T00:00:00Z', to: '2020-01-02T00:00:00Z',
    });
    // Every tile of one VP carries the whole VP's views (the unknown placement adds nothing).
    expect(calendar.events.map((event) => event.observedViews)).toEqual([1500, 1500]);
    expect(calendar.events.map((event) => event.crossPromotionDay)).toEqual([{ index: 1, count: 1 }, { index: 1, count: 1 }]);
    expect(prisma.telegramPost.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.telegramPost.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ workspaceId: 'workspace-1' }),
    }));

    prisma.telegramChannelPublicationScheduleAssignment.findMany.mockResolvedValue([
      { channelId: 'channel-1', selectionMode: 'FULL', selectedSlots: [] },
      { channelId: 'channel-2', selectionMode: 'FULL', selectedSlots: [] },
    ]);

    // One ordinary publication and one oversized album must not leave the
    // former visible as if the response's observation were complete.
    prisma.telegramPost.findMany.mockClear();
    prisma.telegramManagedPost.findMany.mockResolvedValue([
      { id: 'm1', telegramChannelId: 'channel-1', telegramMessageIds: ['a'], scheduledAt: null },
      { id: 'm2', telegramChannelId: 'channel-2', telegramMessageIds: Array.from({ length: 1000 }, (_, i) => `album-${i}`), scheduledAt: new Date('2020-01-01T11:00:00Z') },
      { id: 'm3', telegramChannelId: 'channel-1', telegramMessageIds: ['d'], scheduledAt: new Date('2020-01-01T12:00:00Z') },
    ]);
    const oversized = await service.calendar('user-1', {
      scheduleId: 'schedule-1', from: '2020-01-01T00:00:00Z', to: '2020-01-02T00:00:00Z',
    });
    expect(oversized.events.map((event) => event.observedViews)).toEqual([undefined, undefined]);
    expect(prisma.telegramPost.findMany).not.toHaveBeenCalled();
  });

  it('uses the future per-publisher VP placement instead of the plan anchor date', async () => {
    prisma.telegramChannelPublicationScheduleAssignment.findMany.mockResolvedValue(
      [{ channelId: 'channel-1', selectionMode: 'FULL', selectedSlots: [] }],
    );
    prisma.telegramPublicationSchedule.findFirst.mockResolvedValue({
      id: 'schedule-1',
      workspace: { timezone: 'UTC' },
      slots: [],
    });
    prisma.telegramAdSalePlacement.findMany.mockResolvedValue([]);
    prisma.crossPromotionPlan.findMany.mockResolvedValue([
      {
        id: 'vp-1',
        title: 'OVP: October partner post',
        advertiser: {
          avatarIcon: null,
          crmPeers: [{ photoUrl: 'https://example.com/partner.jpg' }],
        },
        scheduledAt: new Date('2026-10-02T10:00:00.000Z'),
        publisherChannelIds: ['channel-1'],
        publicationPost: {
          publisherPublications: [
            {
              placements: [
                {
                  telegramChannelId: 'channel-1',
                  scheduledAt: '2026-10-04T15:10:00.000Z',
                },
              ],
            },
          ],
        },
      },
    ]);
    prisma.icon.findMany.mockResolvedValue([]);

    const calendar = await service.calendar('user-1', {
      scheduleId: 'schedule-1',
      from: '2026-10-03T00:00:00.000Z',
      to: '2026-10-05T00:00:00.000Z',
    });
    expect(calendar.events).toEqual([
      expect.objectContaining({
        kind: 'VP',
        title: 'OVP: October partner post',
        scheduledAt: '2026-10-04T15:10:00.000Z',
        avatarUrl: 'https://example.com/partner.jpg',
      }),
    ]);
    expect(prisma.crossPromotionPlan.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'workspace-1',
          publisherChannelIds: { hasSome: ['channel-1'] },
        }),
        take: 250,
      }),
    );
  });

  it.each([1, 2])('shows each of %i same-title VP reservations once at its earliest delivery', async (count) => {
    prisma.telegramChannelPublicationScheduleAssignment.findMany.mockResolvedValue(
      [
        { channelId: 'channel-1', selectionMode: 'FULL', selectedSlots: [] },
        { channelId: 'channel-2', selectionMode: 'FULL', selectedSlots: [] },
      ],
    );
    prisma.telegramPublicationSchedule.findFirst.mockResolvedValue({
      id: 'schedule-1',
      workspace: { timezone: 'UTC' },
      slots: [],
    });
    prisma.telegramAdSalePlacement.findMany.mockResolvedValue([]);
    prisma.crossPromotionPlan.findMany.mockResolvedValue(
      Array.from({ length: count }, (_, index) => ({
        id: `vp-${index + 1}`,
        title: 'Admin Hub',
        advertiser: { avatarIcon: null, crmPeers: [] },
        scheduledAt: new Date('2026-10-29T18:10:00.000Z'),
        publisherChannelIds: ['channel-1', 'channel-2'],
        placementPostIds: [{ publicationId: 'publisher-post-1', telegramChannelId: 'channel-2', managedPostId: 'linked' }],
        publicationPost: {
          publisherPublications: [
            {
              id: 'publisher-post-1',
              placements: [
                {
                  telegramChannelId: 'channel-1',
                  scheduledAt: '2026-10-29T18:10:00.000Z',
                },
                {
                  telegramChannelId: 'channel-2',
                  scheduledAt: '2026-10-29T20:00:00.000Z',
                },
                {
                  telegramChannelId: 'outside-workspace-channel',
                  scheduledAt: '2026-10-29T17:00:00.000Z',
                },
              ],
            },
          ],
        },
      })),
    );
    prisma.icon.findMany.mockResolvedValue([]);

    const calendar = await service.calendar('user-1', {
      scheduleId: 'schedule-1',
      from: '2026-10-29T00:00:00.000Z',
      to: '2026-10-30T00:00:00.000Z',
    });
    expect(calendar.events).toEqual([
      ...Array.from({ length: count }, (_, index) =>
        expect.objectContaining({
          kind: 'VP',
          title: 'Admin Hub',
          crossPromotionPlanId: `vp-${index + 1}`,
          publicationId: 'publisher-post-1',
          deliveries: [
            { channelId: 'channel-1', scheduledAt: '2026-10-29T18:10:00.000Z' },
            { channelId: 'channel-2', scheduledAt: '2026-10-29T20:00:00.000Z', managedPostId: 'linked' },
          ],
          scheduledAt: '2026-10-29T18:10:00.000Z',
        }),
      ),
    ]);
  });

  it('rejects inaccessible channels before loading schedule data', async () => {
    prisma.telegramChannel.findMany.mockResolvedValue([{ id: 'channel-1' }]);
    await expect(
      service.occurrencesByChannels('user-1', {
        channelIds: 'channel-1,other-workspace-channel',
        from: '2026-10-24T00:00:00.000Z',
        to: '2026-10-25T00:00:00.000Z',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(
      prisma.telegramChannelPublicationScheduleAssignment.findMany,
    ).not.toHaveBeenCalled();
  });

  it('rejects oversized channel lists and date ranges without database work', async () => {
    const range = {
      from: '2026-10-24T00:00:00.000Z',
      to: '2026-12-26T00:00:00.000Z',
    };
    await expect(
      service.occurrencesByChannels('user-1', {
        channelIds: 'channel-1',
        ...range,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.occurrencesByChannels('user-1', {
        channelIds: Array.from({ length: 101 }, (_, i) => `c-${i}`).join(','),
        from: range.from,
        to: '2026-10-25T00:00:00.000Z',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.telegramChannel.findMany).not.toHaveBeenCalled();
  });
});
