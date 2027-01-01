import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TelegramPublicationSchedulesController } from './telegram-publication-schedules.controller';
import { TelegramPublicationSchedulesService } from './telegram-publication-schedules.service';
import * as advertised from '../telegram-ad-sales/telegram-advertised-channel';

const start = new Date('2026-03-29T23:45:00+02:00');
const query = {
  channelIds: 'a,b',
  from: '2026-03-29T00:00:00+01:00',
  to: '2026-03-30T00:00:00+02:00',
};
const ad = {
  id: 'ad',
  telegramChannelId: 'a',
  telegramAdSaleId: 'sale',
  sale: { title: 'Sale', financeSkipped: false, placements: [], payments: [] },
  agreedPrice: new Prisma.Decimal('200'),
  currency: 'UAH',
  expectedViews: 1700,
  scheduledAt: start,
  publishedAt: start,
  topDurationMinutesSnapshot: 60,
  feedDurationHoursSnapshot: 24,
  deleteAfterHoursSnapshot: 24,
  isPermanentSnapshot: false,
};
const next = new Date('2026-03-30T00:15:00+02:00');
const range = { ...query, to: '2026-03-30T01:00:00+02:00' };
const after = (minutes: number) => new Date(+start + minutes * 60000);
const scheduledPost = {
  id: 'post',
  telegramChannelId: 'a',
  scheduledAt: next,
  telegramMessageIds: [],
};
const cover = {
  id: 'cover',
  telegramChannelId: 'a',
  telegramMessageId: '2',
  postDate: next,
};
beforeEach(() => {
  jest.useFakeTimers({ now: +start + 3 * 3600000 });
});
afterEach(() => {
  jest.useRealTimers();
});
const channels = ['a', 'b'].map((id) => ({
  id,
  autoSyncEnabled: true,
  syncIncludePostMetrics: true,
  syncSourceStates: [
    {
      source: 'syncIncludePostMetrics',
      status: 'success',
      lastSuccessAt: after(180),
    },
  ],
}));
function read({
  posts = [] as object[],
  history = [] as object[],
  ads = [ad] as object[],
  dealPlacements = [] as object[],
  scope = channels,
  range = query,
  permissions = ['dashboard.view', 'adSales.sales.view'],
  plans = [] as object[],
  tops = [] as object[],
  guarded = [] as object[],
  adSlots = ['AD'],
  onManaged = (_args: unknown): void => undefined,
} = {}) {
  const rows = (items: object[]) => ({
    findMany: () => Promise.resolve(items),
  });
  const db = {
    workspace: {
      findUnique: () => Promise.resolve({ timezone: 'Europe/Warsaw' }),
    },
    telegramChannel: rows(scope),
    telegramChannelPublicationScheduleAssignment: rows([
      {
        channelId: 'a',
        selectionMode: 'FULL',
        selectedSlots: [],
        schedule: {
          slots: [...adSlots, 'CONTENT'].map((id) => ({
            id,
            kind: id === 'CONTENT' ? id : 'AD',
            isActive: true,
            time: '23:45',
          })),
        },
      },
    ]),
    telegramManagedPost: {
      findMany: (args: unknown) => {
        onManaged(args);
        return Promise.resolve(posts);
      },
    },
    telegramAdSalePlacement: {
      findMany: (args: {
        select?: { scheduledAt?: boolean; advertiserLinkId?: boolean };
      }) =>
        Promise.resolve(
          args.select?.scheduledAt
            ? ads
            : args.select?.advertiserLinkId
              ? []
              : dealPlacements,
        ),
    },
    // The history, its protected messages, the tops carried into the range and the VP plans are raw reads.
    $queryRaw: (...sql: unknown[]) => {
      const text = JSON.stringify(sql);
      if (text.includes('MutualPromotionPostDelivery'))
        return Promise.resolve(guarded);
      if (text.includes('CrossPromotionPlan')) return Promise.resolve(plans);
      if (text.includes('AudienceSnapshot')) return Promise.resolve([]);
      return Promise.resolve(
        text.includes('TelegramAdSalePlacement') ? tops : history,
      );
    },
  };
  const service = new TelegramPublicationSchedulesService(
    db as never,
    {
      resolveWorkspaceIdForUser: () => Promise.resolve('workspace'),
    } as never,
    {} as never,
  );
  const controller = new TelegramPublicationSchedulesController(service, {
    require: (_user: string, key: string) =>
      permissions.includes(key)
        ? Promise.resolve({
            permissionKeys: permissions,
            featureIds: [
              'dashboard',
              'adSales.sales',
              'advertising',
              'channels',
            ],
            isOwner: false,
          })
        : Promise.reject(new ForbiddenException()),
  } as never);
  return controller.dashboardCalendar(
    { sub: 'user', email: 'user@example.test' },
    range,
  );
}

it('checks 1/24 against the next Telegram post across local midnight on a DST day', async () => {
  const result = await read({
    history: [
      {
        id: 'other',
        telegramChannelId: 'b',
        postDate: new Date(+start + 5000),
        telegramMessageId: '1',
      },
      cover,
    ],
  });
  expect(result.adSlotsByChannel.a).toMatchObject([
    { scheduledAt: start.toISOString(), state: 'OCCUPIED' },
  ]);
  expect(result.placements).toMatchObject([
    {
      topMinutes: 60,
      feedHours: 24,
      actualTopMinutes: 30,
      violation: true,
      reason: 'TOP_SHORT',
      plannedDeleteAt: '2026-03-30T21:45:00.000Z',
    },
  ]);
  expect(result.publications.map((p) => p.id)).not.toContain('cover');
});

it('returns the whole leads deal composition even when the calendar shows one channel and day', async () => {
  const result = await read({
    ads: [{ ...ad, sale: { ...ad.sale, dealKind: 'LEADS' } }],
    dealPlacements: [
      { telegramAdSaleId: 'sale', telegramChannelId: 'a' },
      { telegramAdSaleId: 'sale', telegramChannelId: 'b' },
    ],
  });
  expect(result.dealCompositions).toEqual([
    { adSaleId: 'sale', channelIds: ['a', 'b'] },
  ]);
});

it('retains the explicitly selected network for a leads placement', async () => {
  const result = await read({
    ads: [{ ...ad, sale: { ...ad.sale, dealKind: 'LEADS' } }],
    dealPlacements: [
      {
        telegramAdSaleId: 'sale',
        telegramChannelId: 'a',
        network: { id: 'n', workspaceId: 'workspace' },
      },
    ],
  });
  expect(result.dealCompositions).toMatchObject([
    {
      adSaleId: 'sale',
      networkAssignments: [{ channelId: 'a', networkId: 'n' }],
    },
  ]);
});

it('does not expose a network from a different workspace', async () => {
  const result = await read({
    ads: [{ ...ad, sale: { ...ad.sale, dealKind: 'LEADS' } }],
    dealPlacements: [
      {
        telegramAdSaleId: 'sale',
        telegramChannelId: 'a',
        network: { id: 'foreign', workspaceId: 'other' },
      },
    ],
  });
  expect(result.dealCompositions).toEqual([
    { adSaleId: 'sale', channelIds: ['a'] },
  ]);
});

it('does not present a truncated deal composition as complete', async () => {
  const result = await read({
    ads: [{ ...ad, sale: { ...ad.sale, dealKind: 'LEADS' } }],
    dealPlacements: Array.from({ length: 5001 }, (_, i) => ({
      telegramAdSaleId: 'sale',
      telegramChannelId: String(i),
    })),
  });
  expect(result.dealCompositions).toBeUndefined();
});

it('distinguishes no successor from disabled history sync', async () => {
  expect((await read()).placements[0]).toMatchObject({
    actualTopMinutes: null,
    violation: null,
    reason: 'NO_NEXT_POST',
  });
  const result = await read({
    scope: channels.map((c) => ({ ...c, autoSyncEnabled: false })),
    history: [{ ...cover, postDate: after(120) }],
  });
  // The time on top is still counted from the two posts, without confirming the format.
  expect(result.placements[0]).toMatchObject({
    actualTopMinutes: 120,
    violation: null,
    reason: 'UNSYNCED',
  });
});

it('tells a deal paid per request apart from a paid placement', async () => {
  const sale = {
    ...ad.sale,
    dealKind: 'LEADS',
    financeSkipped: true,
    leadUnitPrice: new Prisma.Decimal('7'),
    leadCount: null,
    settlementCurrency: 'UAH',
  };
  expect((await read({ ads: [{ ...ad, sale }] })).placements[0].leads).toEqual({
    count: null,
    unitPrice: '7',
    currency: 'UAH',
    channel: null,
  });
  expect((await read()).placements[0].leads).toBeNull();
});

it('returns each advertised channel and photo once for its placements', async () => {
  const spy = jest
    .spyOn(advertised, 'readDealAdvertisedChannels')
    .mockResolvedValue([
      {
        title: 'Mirror',
        photoUrl: 'https://example.test/mirror.jpg',
        placementIds: ['ad'],
      },
    ]);
  try {
    const sale = {
      ...ad.sale,
      dealKind: 'LEADS',
      leadCount: null,
      leadUnitPrice: null,
      settlementCurrency: 'UAH',
    };
    const result = await read({ ads: [{ ...ad, sale }] });
    expect(result.advertisedChannels).toEqual([
      {
        title: 'Mirror',
        photoUrl: 'https://example.test/mirror.jpg',
        placementIds: ['ad'],
      },
    ]);
    expect(result.placements[0].leads?.channel).toBe('Mirror');
  } finally {
    spy.mockRestore();
  }
});

it("shows the client's own Telegram photo when no chat has one", async () => {
  const telegramPhotoUrl = 'https://example.test/own.jpg';
  const advertiser = {
    displayName: '@Dima',
    telegramUsername: 'dima',
    telegramPhotoUrl,
    crmPeers: [],
  };
  const { placements } = await read({
    ads: [{ ...ad, sale: { ...ad.sale, advertiser } }],
  });
  expect(placements[0].partner?.photoUrl).toBe(telegramPhotoUrl);
});

it('counts albums once, excludes the ad mirror and forecasts VP separately', async () => {
  jest.setSystemTime(start);
  const post = {
    telegramChannelId: 'a',
    status: 'PUBLISHED',
    publishedAt: start,
    telegramMessageIds: ['1'],
  };
  const msg = { telegramChannelId: 'a', postDate: start, album: 'album' };
  const result = await read({
    ads: [{ ...ad, managedPostId: 'managed' }],
    posts: [
      { ...post, id: 'managed' },
      {
        ...post,
        id: 'vp',
        status: 'SCHEDULED',
        publishedAt: null,
        scheduledAt: next,
        telegramMessageIds: [],
        group: { systemKey: 'MUTUAL_PROMOTION' },
      },
    ],
    history: [
      { ...msg, id: 'm1', telegramMessageId: '1' },
      {
        ...msg,
        id: 'm2',
        telegramMessageId: '2',
        postDate: new Date(+start + 1000),
      },
    ],
    range,
    permissions: [
      'dashboard.view',
      'adSales.sales.view',
      'advertising.view',
      'channels.view',
    ],
  });
  expect(result.publications.map((p) => p.kind)).toEqual(['AD', 'VP']);
  expect(result.publications[1].scheduledAt).toBe(next.toISOString());
  expect(result.placements[0]).toMatchObject({
    actualTopMinutes: null,
    projectedTopMinutes: 30,
    violation: true,
    reason: 'TOP_SHORT',
  });
});

it('flags early deletion in the feed even after exactly one hour on top', async () => {
  const hour = after(60);
  const history = [{ id: 'later', telegramChannelId: 'a', postDate: hour }];
  expect((await read({ history })).placements[0]).toMatchObject({
    violation: false,
    actualTopMinutes: 60,
  });
  expect(
    (await read({ history, ads: [{ ...ad, deletedAt: hour }] })).placements[0],
  ).toMatchObject({ violation: true, reason: 'FEED_SHORT' });
});

it('rejects inaccessible channels and overflow instead of returning partial evidence', async () => {
  await expect(read({ scope: [] })).rejects.toMatchObject({ status: 404 });
  await expect(read({ history: Array(5001).fill({}) })).rejects.toMatchObject({
    status: 400,
  });
});

it('uses actual delivery over stale schedules and never accepts coverage beyond the last sync', async () => {
  const history = [{ ...cover, postDate: after(120) }];
  const posts = [scheduledPost];
  const scope = channels.map((c) => ({
    ...c,
    syncSourceStates: [{ ...c.syncSourceStates[0], lastSuccessAt: start }],
  }));
  expect((await read({ history, posts })).placements[0].actualTopMinutes).toBe(
    120,
  );
  expect((await read({ history, scope })).placements[0].violation).toBeNull();
});

it('projects a scheduled ad from its managed deletion time and does not count it twice', async () => {
  jest.setSystemTime(+start - 60000);
  const scheduled = {
    ...ad,
    status: 'SCHEDULED',
    publishedAt: null,
    managedPostId: 'draft',
    deleteAfterHoursSnapshot: null,
  };
  const draft = {
    ...scheduledPost,
    id: 'draft',
    scheduledAt: start,
    deleteAt: next,
  };
  const result = await read({ ads: [scheduled], posts: [draft] });
  expect(result.publications).toMatchObject([
    { kind: 'AD', status: 'SCHEDULED' },
  ]);
  expect(result.placements[0]).toMatchObject({
    plannedDeleteAt: next.toISOString(),
    reason: 'FEED_SHORT',
    violation: true,
  });
});

it.each(['AUTO_DELETED', 'MISSING'])(
  'retains published ads and content after %s',
  async (telegramRemoteStatus) => {
    const post = {
      telegramChannelId: 'a',
      telegramMessageIds: [],
      telegramRemoteStatus,
    };
    const later = after(240);
    const result = await read({
      ads: [
        { ...ad, managedPostId: 'first', deletedAt: later },
        {
          ...ad,
          id: 'second',
          status: 'COMPLETED',
          managedPostId: 'secondPost',
          scheduledAt: next,
          publishedAt: next,
          deletedAt: later,
        },
      ],
      posts: [
        { ...post, id: 'first', publishedAt: start },
        { ...post, id: 'secondPost', publishedAt: next },
        { ...post, id: 'content', publishedAt: new Date(+next + 1800000) },
        {
          ...post,
          id: 'missingSchedule',
          scheduledAt: new Date(+start + 5000),
        },
      ],
      range,
    });
    expect(result.publications.map((p) => p.id)).toEqual([
      'ad',
      'second',
      'content',
    ]);
    expect(result.placements.map((p) => p.actualTopMinutes)).toEqual([30, 30]);
  },
);

it('requires sync through the elapsed promise, even with a later scheduled cover', async () => {
  const posts = [{ ...scheduledPost, scheduledAt: after(300) }];
  const check = async (minutes: number) => {
    const scope = channels.map((c) => ({
      ...c,
      syncSourceStates: [
        { ...c.syncSourceStates[0], lastSuccessAt: after(minutes) },
      ],
    }));
    return (await read({ posts, scope })).placements[0];
  };
  expect(await check(45)).toMatchObject({
    violation: null,
    reason: 'UNSYNCED',
  });
  expect((await check(60)).violation).toBe(false);
  jest.setSystemTime(after(45));
  expect((await check(45)).violation).toBe(false);
});

it.each(['RESERVED', 'SCHEDULED'])(
  'does not verify an overdue %s ad without delivery',
  async (status) => {
    const result = await read({
      ads: [{ ...ad, status, publishedAt: null }],
      history: [cover],
    });
    expect(result.placements[0]).toMatchObject({
      violation: null,
      reason: 'UNPUBLISHED',
      actualTopMinutes: null,
      projectedTopMinutes: null,
    });
  },
);

it('reports a proven short top and early deletion before the next daily sync', async () => {
  const scope = channels.map((c) => ({ ...c, syncSourceStates: [] }));
  const posts = [{ ...scheduledPost, publishedAt: next }];
  expect((await read({ scope, posts })).placements[0]).toMatchObject({
    actualTopMinutes: 30,
    violation: true,
    reason: 'TOP_SHORT',
  });
  const ads = [{ ...ad, deletedAt: after(120) }];
  const result = await read({ scope, ads });
  expect(result.placements[0]).toMatchObject({
    violation: true,
    reason: 'FEED_SHORT',
  });
});

it.each([
  [30, false],
  [31, true],
] as const)(
  'compares both promises with %i seconds lost to delivery',
  async (seconds, violation) => {
    const postDate = new Date(+start + 3600000 - seconds * 1000);
    const history = [{ id: 'cover', telegramChannelId: 'a', postDate }];
    expect((await read({ history })).placements[0].violation).toBe(violation);
    const deletedAt = new Date(+start + 86400000 - seconds * 1000);
    const ads = [{ ...ad, deletedAt }];
    const feed = await read({
      history: [{ ...cover, postDate: after(60) }],
      ads,
    });
    expect(feed.placements[0].violation).toBe(violation);
  },
);

it('requires dashboard access and names an untitled sale after the advertiser', async () => {
  await expect(
    read({ permissions: ['adSales.sales.view'] }),
  ).rejects.toMatchObject({ status: 403 });
  const ads = [
    {
      ...ad,
      sale: { ...ad.sale, title: null, advertiserName: 'Private advertiser' },
    },
  ];
  expect((await read({ ads })).placements[0].title).toBe('Private advertiser');
});

const vpPost = {
  ...scheduledPost,
  title: 'Partner · 5/12',
  status: 'SCHEDULED',
  scheduledAt: start,
  group: { systemKey: 'MUTUAL_PROMOTION' },
};
const outPost = {
  ...vpPost,
  status: 'PUBLISHED',
  scheduledAt: null,
  publishedAt: after(0.05),
};
const adPost = { ...vpPost, group: { systemKey: 'ADVERTISE' } };
it.each([
  ['a sale', [{ ...ad, publishedAt: after(4) }], []],
  ['a sale with its post', [{ ...ad, managedPostId: 'post' }], [vpPost]],
  ['an ad post without a deal', [], [adPost]],
  ['a VP', [], [vpPost]],
  ['a VP that came out seconds later', [], [outPost]],
  [
    'a VP that came out minutes later',
    [],
    [{ ...outPost, publishedAt: after(5) }],
  ],
])(
  'tells a reader without the rights only that a slot is taken by %s',
  async (_, ads, posts) => {
    const content = { ...cover, title: 'News', postDate: after(8) };
    const result = await read({
      ads,
      posts,
      history: [content],
      permissions: ['dashboard.view'],
      plans: [
        { id: 'plan', managedPostId: 'post', plannedAt: start.toISOString() },
      ],
      tops: [{ channelId: 'a', until: after(20) }],
    });
    expect(result.adSlotsByChannel.a).toMatchObject([
      { state: 'OCCUPIED', postId: null, postTitle: null },
    ]);
    expect(result.placements).toEqual([]);
    expect(result.carriedTops).toEqual([]);
    // Ordinary posts stay with their times.
    expect(result.publications).toMatchObject([
      { id: 'cover', kind: 'CONTENT', at: after(8).toISOString() },
    ]);
  },
);

it('says nothing about a sale or a VP outside the slots without the rights', async () => {
  const result = await read({
    ads: [{ ...ad, scheduledAt: after(-90), publishedAt: null }],
    posts: [{ ...vpPost, scheduledAt: after(-60) }],
    permissions: ['dashboard.view'],
  });
  expect(result).toMatchObject({
    publications: [],
    placements: [],
    adSlotsByChannel: { a: [{ state: 'PAST', postId: null }] },
  });
});

it('includes an in-flight post without presenting it as confirmed delivery', async () => {
  const posts = [{ ...scheduledPost, status: 'PUBLISHING' }];
  const result = await read({ posts, range });
  expect(result.publications[1].status).toBe('PUBLISHING');
  expect(result.placements[0].actualTopMinutes).toBeNull();
});

it('includes a failed post that waits for its next attempt', async () => {
  let where: unknown;
  await read({ ads: [], onManaged: (args) => void (where = args) });
  expect(where).toMatchObject({
    where: {
      OR: expect.arrayContaining([
        expect.objectContaining({
          status: 'FAILED',
          deliveryNextAttemptAt: { not: null },
        }),
      ]),
    },
  });
});

it('uses linked Telegram history when a missing managed post has no publication timestamp', async () => {
  const posts = [
    {
      ...scheduledPost,
      telegramRemoteStatus: 'MISSING',
      telegramMessageIds: ['2'],
    },
  ];
  const history = [cover];
  expect((await read({ posts, history })).placements[0].actualTopMinutes).toBe(
    30,
  );
});

it.each([
  ['SCHEDULED', 30, 'TOP_SHORT'],
  ['MISSING', 120, null],
] as const)(
  'checks a reserved ad with a %s linked schedule before later content',
  async (telegramRemoteStatus, minutes, reason) => {
    jest.setSystemTime(start);
    const reserved = {
      ...ad,
      id: 'reserved',
      status: 'RESERVED',
      publishedAt: null,
      scheduledAt: next,
      managedPostId: scheduledPost.id,
    };
    const result = await read({
      range,
      ads: [ad, reserved],
      posts: [
        { ...scheduledPost, status: 'SCHEDULED', telegramRemoteStatus },
        {
          ...scheduledPost,
          id: 'content',
          status: 'SCHEDULED',
          scheduledAt: after(120),
        },
      ],
    });
    expect(result.placements[0]).toMatchObject({
      actualTopMinutes: null,
      projectedTopMinutes: minutes,
      violation: reason !== null,
      reason,
    });
    expect(result.publications.map((p) => p.id)).toEqual(
      reason ? ['ad', 'reserved'] : ['ad'],
    );
  },
);

it('takes one payment as settling the deal and a deal per request by its rest', async () => {
  const deal = (
    id: string,
    payments: number[],
    financeSkipped = false,
    dealKind = 'PLACEMENT',
  ) => ({
    ...ad,
    id,
    managedPostId: id === 'paid' ? 'post' : null,
    scheduledAt: after(400),
    publishedAt: null,
    sale: {
      title: id,
      financeSkipped,
      dealKind,
      placements: [{ agreedPrice: 60 }, { agreedPrice: 40.5 }],
      payments: payments.map((amount) => ({ amount })),
    },
  });
  const ads = [
    deal('paid', [60, 40.5]),
    deal('lower', [100]),
    deal('leads', [100], false, 'LEADS'),
    deal('free', [], true),
    deal('unpaid', []),
  ];
  const wide = { ...query, to: '2026-03-31T00:00:00+02:00' };
  const { placements } = await read({ ads, range: wide });
  expect(
    Object.fromEntries(placements.map((p) => [p.id, [p.paid, p.hasPost]])),
  ).toEqual({
    paid: [true, true],
    lower: [true, false],
    leads: [false, false],
    free: [true, false],
    unpaid: [false, false],
  });
});

it('says who bought the ad, for how much and the expected views', async () => {
  const photoUrl = 'https://example.test/anna.jpg';
  const ads = [
    {
      ...ad,
      sale: {
        ...ad.sale,
        advertiserTelegram: '@old',
        advertiser: {
          displayName: 'Anna Kim',
          telegramUsername: 'annaads',
          crmPeers: [{ photoUrl }],
        },
      },
    },
  ];
  const { placements } = await read({ ads });
  expect(placements[0]).toMatchObject({
    price: '200.00',
    currency: 'UAH',
    expectedViews: 1700,
    partner: { name: 'Anna Kim', username: 'annaads', photoUrl },
  });
});

it('keeps VPs out of the calendar with access to sales alone, but still counts them', async () => {
  const { placements, publications } = await read({
    posts: [{ ...outPost, publishedAt: after(10) }],
  });
  expect(publications.map((row) => row.kind)).toEqual(['AD']);
  expect(placements[0]).toMatchObject({
    reason: 'TOP_SHORT',
    violation: true,
    coveredBy: null,
  });
});

it('keeps the planned time of a VP that came out, the same in every channel', async () => {
  const out = (id: string, channelId: string, publishedAt: Date) => ({
    ...scheduledPost,
    id,
    telegramChannelId: channelId,
    title: 'Swap',
    status: 'PUBLISHED',
    // Publishing clears the post's own time.
    scheduledAt: null,
    publishedAt,
    group: { systemKey: 'MUTUAL_PROMOTION' },
  });
  const { publications } = await read({
    ads: [],
    posts: [
      out('one', 'a', new Date(+start + 3485)),
      out('two', 'b', new Date(+start + 3648)),
      out('early', 'a', after(-60)),
    ],
    plans: ['one', 'two', 'early'].map((managedPostId) => ({
      id: 'plan',
      managedPostId,
      publicationId: 'one',
      advertiserId: null,
      partnerTelegramUsername: 'swap',
      arrivals: null,
      plannedAt: start.toISOString(),
    })),
    permissions: ['dashboard.view', 'advertising.view', 'channels.view'],
  });
  expect(publications.map((row) => [row.id, row.scheduledAt])).toEqual([
    // Sent by hand before its time: the plan says nothing about it any more.
    ['early', null],
    ['one', start.toISOString()],
    ['two', start.toISOString()],
  ]);
  expect(publications[1].promotion).toEqual(publications[2].promotion);
  expect(publications[1].promotion).not.toHaveProperty('plannedAt');
});

it('names the post a short top was counted to, never an overdue one or one after a deletion', async () => {
  const overdue = {
    ...scheduledPost,
    id: 'overdue',
    title: 'Overdue',
    status: 'SCHEDULED',
    scheduledAt: after(20),
  };
  const history = [{ ...cover, title: 'News' }];
  const covered = await read({ posts: [overdue], history });
  expect(covered.placements[0]).toMatchObject({
    actualTopMinutes: 30,
    reason: 'TOP_SHORT',
    coveredBy: {
      at: next.toISOString(),
      kind: 'CONTENT',
      title: 'News',
      status: 'PUBLISHED',
    },
  });
  const deleted = await read({
    ads: [{ ...ad, deletedAt: after(10) }],
    history,
  });
  expect(deleted.placements[0]).toMatchObject({
    actualTopMinutes: 10,
    reason: 'TOP_SHORT',
    coveredBy: null,
  });
});

const vpRights = ['dashboard.view', 'advertising.view', 'channels.view'];
const news = { ...cover, title: 'News' };
const guard = (id: string, kind: 'AD' | 'VP', album: string | null = null) => ({
  id,
  telegramChannelId: 'a',
  telegramMessageId: id,
  album,
  kind,
});

it('hides a message of a sale or a VP that only the Telegram history shows', async () => {
  // The managed post lost its publication time, the sale is dated outside the range:
  // neither is among the dated rows, the message alone is.
  const inSlot = { ...news, id: 'in-slot', postDate: after(0.05) };
  const part = { ...news, id: 'part', telegramMessageId: '3', album: 'set' };
  const read1 = (permissions: string[]) =>
    read({
      ads: [],
      history: [inSlot, part],
      // The linked member of the album was posted just outside the range.
      guarded: [guard('in-slot', 'VP'), guard('gone', 'AD', 'set')],
      permissions,
      range,
    });
  const hidden = await read1(['dashboard.view']);
  expect(hidden.publications).toEqual([]);
  expect(hidden.adSlotsByChannel.a).toMatchObject([
    { state: 'OCCUPIED', postId: null, postTitle: null },
  ]);
  expect(JSON.stringify(hidden)).not.toContain('News');
  // Each right opens its own kind, as an ordinary post like before.
  expect((await read1(vpRights)).publications).toMatchObject([
    { id: 'in-slot', kind: 'CONTENT', title: 'News' },
  ]);
  expect(
    (await read1(['dashboard.view', 'adSales.sales.view'])).publications,
  ).toMatchObject([{ id: 'part', kind: 'CONTENT' }]);
});

it('marks every ad slot of the minute as taken by a hidden sale', async () => {
  const result = await read({
    adSlots: ['first', 'second'],
    permissions: ['dashboard.view'],
  });
  expect(result.adSlotsByChannel.a).toMatchObject([
    { slotId: 'first', state: 'OCCUPIED', postId: null, postTitle: null },
    { slotId: 'second', state: 'OCCUPIED', postId: null, postTitle: null },
  ]);
});

it('shows VPs and hides sales with the right to promotions alone', async () => {
  const result = await read({
    adSlots: ['first', 'second'],
    posts: [{ ...outPost, publishedAt: after(10) }],
    history: [news],
    guarded: [guard('cover', 'AD')],
    permissions: vpRights,
    range,
  });
  expect(result.publications).toMatchObject([
    { id: 'post', kind: 'VP', title: 'Partner · 5/12' },
  ]);
  expect(result.publications[0]).toHaveProperty('promotion');
  expect(result.placements).toEqual([]);
  expect(result.carriedTops).toEqual([]);
  expect(result.adSlotsByChannel.a).toMatchObject([
    { state: 'OCCUPIED', postId: null },
    { state: 'OCCUPIED', postId: null },
  ]);
  expect(JSON.stringify(result)).not.toMatch(/News|sale|Sale/);
});

it('treats a seller who sees only their own sales as a reader without the right', async () => {
  const result = await read({
    adSlots: ['first', 'second'],
    history: [news],
    guarded: [guard('cover', 'AD')],
    permissions: [
      'dashboard.view',
      'adSales.sales.view',
      'adSales.sales.editOwn',
    ],
    range,
  });
  expect(result).toMatchObject({ placements: [], publications: [] });
  expect(result.adSlotsByChannel.a).toMatchObject([
    { state: 'OCCUPIED', postId: null, postTitle: null },
    { state: 'OCCUPIED', postId: null, postTitle: null },
  ]);
});

it.each([
  ['a sale', [ad], []],
  [
    'a VP that came out after the post',
    [],
    [{ ...outPost, publishedAt: after(0.2) }],
  ],
])(
  'keeps a visible post named in the minute it shares with %s that is hidden',
  async (_, ads, posts) => {
    const result = await read({
      adSlots: ['first', 'second'],
      ads,
      posts,
      history: [{ ...news, postDate: after(0.1) }],
      permissions: ['dashboard.view'],
    });
    expect(result.publications).toMatchObject([
      { id: 'cover', kind: 'CONTENT' },
    ]);
    expect(result.placements).toEqual([]);
    expect(result.adSlotsByChannel.a).toMatchObject([
      { state: 'OCCUPIED', postId: 'cover', postTitle: 'News' },
      { state: 'OCCUPIED', postId: 'cover', postTitle: 'News' },
    ]);
  },
);

it.each([
  ['a sale', 'AD' as const, vpRights],
  ['a VP', 'VP' as const, ['dashboard.view', 'adSales.sales.view']],
])(
  'hides a managed post of %s known only through its Telegram message',
  async (_, kind, other) => {
    // The post sits in an ordinary group; the placement or delivery names the message alone.
    const stored = { ...outPost, id: 'stored', mutualPromotionDelivery: null };
    const numbered = { ...stored, id: 'numbered', telegramMessageIds: ['7'] };
    const posts = [
      { ...stored, telegramPostId: 'm1', publishedAt: after(0.05) },
      { ...numbered, publishedAt: after(10) },
    ].map((post) => ({ ...post, group: null, title: 'Hidden title' }));
    const guarded = [
      guard('m1', kind),
      { ...guard('m2', kind), telegramMessageId: '7' },
    ];
    const hidden = await read({
      ads: [],
      posts,
      guarded,
      permissions: other,
      range,
    });
    expect(hidden.publications).toEqual([]);
    expect(hidden.adSlotsByChannel.a).toMatchObject([
      { state: 'OCCUPIED', postId: null, postTitle: null },
    ]);
    expect(JSON.stringify(hidden)).not.toContain('Hidden title');
  },
);
