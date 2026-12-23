import { TelegramPublicationSchedulesService } from './telegram-publication-schedules.service';

const start = new Date('2026-03-29T23:45:00+02:00');
const query = { channelIds: 'a,b', from: '2026-03-29T00:00:00+01:00', to: '2026-03-30T00:00:00+02:00' };
const ad = {
  id: 'ad', telegramChannelId: 'a', telegramAdSaleId: 'sale', sale: { title: 'Sale' },
  scheduledAt: start, publishedAt: start, topDurationMinutesSnapshot: 60,
  feedDurationHoursSnapshot: 24, deleteAfterHoursSnapshot: 24, isPermanentSnapshot: false,
};
const next = new Date('2026-03-30T00:15:00+02:00');
beforeEach(() => { jest.useFakeTimers({ now: +start + 3 * 3600000 }); });
afterEach(() => { jest.useRealTimers(); });
const channels = ['a', 'b'].map(id => ({
  id, autoSyncEnabled: true, syncIncludePostMetrics: true,
  syncSourceStates: [{ source: 'syncIncludePostMetrics', status: 'success', lastSuccessAt: new Date(+start + 3 * 3600000) }],
}));
function read({ posts = [] as object[], history = [] as object[], ads = [ad] as object[], scope = channels, range = query } = {}) {
  const rows = (items: object[]) => ({ findMany: () => Promise.resolve(items) });
  const db = {
    workspace: { findUnique: () => Promise.resolve({ timezone: 'Europe/Warsaw' }) },
    telegramChannel: rows(scope),
    telegramChannelPublicationScheduleAssignment: rows([{
      channelId: 'a', selectionMode: 'FULL', selectedSlots: [],
      schedule: { slots: ['AD', 'CONTENT'].map(kind => ({ id: kind, kind, isActive: true, time: '23:45' })) },
    }]),
    telegramManagedPost: rows(posts), telegramAdSalePlacement: rows(ads), $queryRaw: () => Promise.resolve(history),
  };
  return new TelegramPublicationSchedulesService(db as never, {
    resolveWorkspaceIdForUser: () => Promise.resolve('workspace'),
  } as never, {} as never).dashboardCalendar('user', range);
}

it('checks 1/24 against the next Telegram post across local midnight on a DST day', async () => {
  const result = await read({ history: [
    { id: 'other', telegramChannelId: 'b', postDate: new Date(+start + 5000), telegramMessageId: '1' },
    { id: 'cover', telegramChannelId: 'a', postDate: next, telegramMessageId: '1' },
  ] });
  expect(result.adSlotsByChannel.a).toMatchObject([{ scheduledAt: start.toISOString(), state: 'OCCUPIED' }]);
  expect(result.placements).toMatchObject([{
    topMinutes: 60, feedHours: 24, actualTopMinutes: 30, violation: true, reason: 'TOP_SHORT',
    plannedDeleteAt: '2026-03-30T21:45:00.000Z',
  }]);
  expect(result.publications.map(p => p.id)).not.toContain('cover');
});

it('distinguishes no successor from disabled history sync', async () => {
  expect((await read()).placements[0]).toMatchObject({
    actualTopMinutes: null, violation: null, reason: 'NO_NEXT_POST',
  });
  const result = await read({ scope: channels.map(c => ({ ...c, autoSyncEnabled: false })),
    history: [{ id: 'later', telegramChannelId: 'a', postDate: new Date(+start + 7200000) }] });
  expect(result.placements[0]).toMatchObject({ actualTopMinutes: null, violation: null, reason: 'UNSYNCED' });
});

it('counts albums once, excludes the ad mirror and deleted posts, and forecasts VP separately', async () => {
  jest.setSystemTime(start);
  const post = { telegramChannelId: 'a', status: 'PUBLISHED', publishedAt: start, telegramMessageIds: ['1'] };
  const msg = { telegramChannelId: 'a', postDate: start, album: 'album' };
  const result = await read({
    ads: [{ ...ad, managedPostId: 'managed' }],
    posts: [
      { ...post, id: 'managed' },
      { ...post, id: 'deleted', telegramMessageIds: ['3'], telegramRemoteStatus: 'AUTO_DELETED', publishedAt: new Date(+start + 5000) },
      { ...post, id: 'vp', status: 'SCHEDULED', publishedAt: null, scheduledAt: next,
        telegramMessageIds: [], group: { systemKey: 'MUTUAL_PROMOTION' } },
    ],
    history: [
      { ...msg, id: 'm1', telegramMessageId: '1' },
      { ...msg, id: 'm2', telegramMessageId: '2', postDate: new Date(+start + 1000) },
      { ...msg, id: 'm3', telegramMessageId: '3', album: null, postDate: new Date(+start + 5000) },
    ],
    range: { ...query, to: '2026-03-30T01:00:00+02:00' },
  });
  expect(result.publications.map(p => p.kind)).toEqual(['AD', 'VP']);
  expect(result.placements[0]).toMatchObject({
    actualTopMinutes: null, projectedTopMinutes: 30, violation: true, reason: 'TOP_SHORT',
  });
});

it('flags early deletion in the feed even after exactly one hour on top', async () => {
  const hour = new Date(+start + 3600000);
  const history = [{ id: 'later', telegramChannelId: 'a', postDate: hour }];
  expect((await read({ history })).placements[0]).toMatchObject({ violation: false, actualTopMinutes: 60 });
  expect((await read({ history, ads: [{ ...ad, deletedAt: hour }] })).placements[0])
    .toMatchObject({ violation: true, reason: 'FEED_SHORT' });
});

it('rejects inaccessible channels and overflow instead of returning partial evidence', async () => {
  await expect(read({ scope: [] })).rejects.toMatchObject({ status: 404 });
  await expect(read({ history: Array(5001).fill({}) })).rejects.toMatchObject({ status: 400 });
});

it('uses actual delivery over stale schedules and never accepts coverage beyond the last sync', async () => {
  const history = [{ id: 'later', telegramChannelId: 'a', postDate: new Date(+start + 7200000) }];
  const posts = [{ id: 'stale', telegramChannelId: 'a', telegramMessageIds: [], scheduledAt: next }];
  const scope = channels.map(c => ({ ...c, syncSourceStates: [{ ...c.syncSourceStates[0], lastSuccessAt: start }] }));
  expect((await read({ history, posts })).placements[0].actualTopMinutes).toBe(120);
  expect((await read({ history, scope })).placements[0].violation).toBeNull();
});

it('projects a scheduled ad from its managed deletion time and does not count it twice', async () => {
  jest.setSystemTime(+start - 60000);
  const scheduled = { ...ad, status: 'SCHEDULED', publishedAt: null, managedPostId: 'draft', deleteAfterHoursSnapshot: null };
  const draft = { id: 'draft', telegramChannelId: 'a', telegramMessageIds: [], scheduledAt: start, deleteAt: next };
  const result = await read({ ads: [scheduled], posts: [draft] });
  expect(result.publications).toMatchObject([{ kind: 'AD', status: 'SCHEDULED' }]);
  expect(result.placements[0]).toMatchObject({ plannedDeleteAt: next.toISOString(), reason: 'FEED_SHORT', violation: true });
});
