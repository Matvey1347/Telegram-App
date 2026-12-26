import { readPostcardResult } from './dashboard-postcard-result-read';

it('combines complete-day departures with observed plan links without double-counting a link', async () => {
  const prisma = {
    telegramChannelStatsPoint: { findMany: jest.fn().mockResolvedValue([
      { telegramChannelId: 'a', date: new Date('2026-12-12'), value: -2 },
      { telegramChannelId: 'b', date: new Date('2026-12-12'), value: -3 },
    ]) },
    crossPromotionPlan: { findMany: jest.fn().mockImplementation(({ where }: { where: { scheduledAt: { lte: Date } } }) => Promise.resolve([
      { id: 'p', scheduledAt: new Date('2026-12-12T12:00Z'), targets: [{ telegramChannelId: 'a', inviteLinkId: 'l' }], placementPostIds: [{ managedPostId: 'post', telegramChannelId: 'b' }] },
      { id: 'q', scheduledAt: new Date('2026-12-12T13:00Z'), targets: [{ telegramChannelId: 'a', inviteLinkId: 'l' }], placementPostIds: [{ managedPostId: 'post', telegramChannelId: 'b' }] },
      { id: 'today', scheduledAt: new Date('2026-12-13T10:00Z'), targets: [{ telegramChannelId: 'a', inviteLinkId: 'today-link' }], placementPostIds: [{ managedPostId: 'post', telegramChannelId: 'b' }] },
    ].filter((plan) => plan.scheduledAt <= where.scheduledAt.lte))) },
    mutualPromotionFolderParticipant: { findMany: jest.fn().mockResolvedValue([]) },
    telegramManagedPost: { findMany: jest.fn().mockResolvedValue([{ id: 'post', publishedAt: new Date('2026-12-12T12:00Z') }]) },
    telegramInviteLink: { findMany: jest.fn().mockResolvedValue([{ id: 'l', requestedCount: 9, requestedObserved: true, requestedObservedAt: new Date('2026-12-13T10:00Z'), createsJoinRequest: true, joinedCount: 0, joinedObserved: true, joinedObservedAt: new Date('2026-12-13T10:00Z') }]) },
  };
  const result = await readPostcardResult(prisma as never, 'w', ['a', 'b'], {
    from: new Date('2026-12-12T00:00:00Z'), to: new Date('2026-12-13T23:59:59.999Z'),
  }, new Date('2026-12-13T12:00:00Z'), 'UTC');
  expect(result).toMatchObject({ pending: 9, departures: 5, difference: null, admitted: 0, complete: false, periodComplete: false, preliminary: true, observedDays: 1, expectedDays: 1, availableFrom: '2026-12-12' });
  expect(result.promotions).toHaveLength(2);
  expect(result.promotions.every((promotion) => promotion.pending === null)).toBe(true);
  expect(prisma.crossPromotionPlan.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ scheduledAt: expect.objectContaining({ lte: new Date('2026-12-12T23:59:59.999Z') }) }) }));
});

it('keeps ambiguous legacy partner placements as unknown instead of dropping them', async () => {
  const at = new Date('2026-12-12T12:00:00Z');
  const prisma = {
    telegramChannelStatsPoint: { findMany: jest.fn().mockResolvedValue([{ telegramChannelId: 'a', date: new Date('2026-12-12'), value: 2 }]) },
    crossPromotionPlan: { findMany: jest.fn().mockResolvedValue([{ id: 'legacy', scheduledAt: at, targets: [{ telegramChannelId: 'a', inviteLinkId: 'one' }, { telegramChannelId: 'a', inviteLinkId: 'two' }], placementPostIds: [], publicationPost: { partnerPlacements: [{ scheduledAt: at.toISOString() }] } }]) },
    mutualPromotionFolderParticipant: { findMany: jest.fn().mockResolvedValue([]) },
    telegramInviteLink: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const result = await readPostcardResult(prisma as never, 'w', ['a'], { from: new Date('2026-12-12T00:00:00Z'), to: new Date('2026-12-12T23:59:59.999Z') }, new Date('2026-12-13T12:00:00Z'), 'UTC');
  expect(result).toMatchObject({ pending: null, knownLinks: 0, totalLinks: 2, admitted: null });
  expect(result.promotions).toEqual([{ id: 'legacy', date: '2026-12-12', pending: null }]);
});

it('retains explicit partner placements and does not present a partial promotion as complete', async () => {
  const at = '2026-12-12T12:00:00Z';
  const target = (id: string) => ({ telegramChannelId: 'a', inviteLinkId: id });
  const publication = (id: string) => ({ target: target(id), placements: [{ scheduledAt: at }] });
  const observed = (id: string, count: number) => ({ id, requestedCount: count, requestedObserved: true, requestedObservedAt: new Date(at), createsJoinRequest: true, joinedCount: 0, joinedObserved: true, joinedObservedAt: new Date(at) });
  const prisma = {
    telegramChannelStatsPoint: { findMany: jest.fn().mockResolvedValue([{ telegramChannelId: 'a', date: new Date('2026-12-12'), value: 2 }]) },
    crossPromotionPlan: { findMany: jest.fn().mockResolvedValue([
      { id: 'external', scheduledAt: new Date(at), targets: [target('one')], placementPostIds: [], publicationPost: { partnerPublications: [publication('one')] } },
      { id: 'same-channel', scheduledAt: new Date(at), targets: [target('two'), target('missing')], placementPostIds: [{ managedPostId: 'own', telegramChannelId: 'a' }], publicationPost: { partnerPublications: [publication('two'), publication('missing')] } },
    ]) },
    mutualPromotionFolderParticipant: { findMany: jest.fn().mockResolvedValue([]) },
    telegramManagedPost: { findMany: jest.fn().mockResolvedValue([{ id: 'own', publishedAt: new Date(at) }]) },
    telegramInviteLink: { findMany: jest.fn().mockResolvedValue([observed('one', 4), observed('two', 6)]) },
  };
  const result = await readPostcardResult(prisma as never, 'w', ['a'], { from: new Date('2026-12-12T00:00:00Z'), to: new Date('2026-12-12T23:59:59.999Z') }, new Date('2026-12-13T12:00:00Z'), 'UTC');
  expect(result).toMatchObject({ pending: 10, knownLinks: 2, totalLinks: 3, admitted: null });
  expect(result.promotions).toEqual([
    { id: 'external', date: '2026-12-12', pending: 4 },
    { id: 'same-channel', date: '2026-12-12', pending: null },
  ]);
});
