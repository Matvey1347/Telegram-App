import { readPostcardResult } from './dashboard-postcard-result-read';

it('uses the nearest saved start and includes future or unobserved VPs as missing', async () => {
  const start = new Date('2026-12-12T00:00:00Z');
  const now = new Date('2026-12-15T12:00:00Z');
  const prisma = {
    telegramChannel: { findMany: jest.fn().mockResolvedValue([{ id: 'a', currentSubscribersCount: 95 }]) },
    telegramChannelAudienceSnapshot: { findFirst: jest.fn().mockImplementation(({ where }: { where: { collectedAt: { gte?: Date } } }) => Promise.resolve(where.collectedAt.gte
      ? { subscribersCount: 101, collectedAt: new Date('2026-12-12T00:30:00Z') }
      : { subscribersCount: 100, collectedAt: new Date('2026-12-11T23:00:00Z') })) },
    crossPromotionPlan: { findMany: jest.fn().mockResolvedValue([
      { id: 'p', scheduledAt: new Date('2026-12-12T12:00:00Z'), targets: [{ telegramChannelId: 'a', inviteLinkId: 'one' }], placementPostIds: [{ managedPostId: 'post', telegramChannelId: 'b' }] },
      { id: 'future', scheduledAt: new Date('2026-12-20T12:00:00Z'), targets: [{ telegramChannelId: 'a', inviteLinkId: 'two' }], placementPostIds: [] },
    ]) },
    mutualPromotionFolderParticipant: { findMany: jest.fn().mockResolvedValue([]) },
    telegramManagedPost: { findMany: jest.fn().mockResolvedValue([{ id: 'post' }]) },
    telegramInviteLink: { findMany: jest.fn().mockResolvedValue([{ id: 'one', createsJoinRequest: true, requestedCount: 9, requestedObserved: true, requestedObservedAt: now, telegramCreatedAt: start }]) },
  };
  const result = await readPostcardResult(prisma as never, 'w', [{ id: 'a', title: 'Postcards' }], { from: start, to: now }, now, 'UTC');
  expect(result).toEqual({ startedOn: '2026-12-12', channels: [{ id: 'a', title: 'Postcards', startCount: 101, startDate: '2026-12-12', currentCount: 95 }], waiting: 9, beforeStart: 0, missingPromotions: 1 });
});

it('counts genuine own-channel promotions and leaves an unpublished one missing', async () => {
  const start = new Date('2026-12-12T00:00:00Z'), now = new Date('2026-12-15T12:00:00Z');
  const prisma = {
    telegramChannel: { findMany: jest.fn().mockResolvedValue([{ id: 'a', currentSubscribersCount: 95 }]) },
    telegramChannelAudienceSnapshot: { findFirst: jest.fn().mockResolvedValue(null) },
    crossPromotionPlan: { findMany: jest.fn().mockResolvedValue([
      { id: 'own', kind: 'OWN_CHANNELS', publisherChannelIds: ['b'], scheduledAt: start, targets: [{ telegramChannelId: 'a', inviteLinkId: 'one' }], placementPostIds: [{ managedPostId: 'post', telegramChannelId: 'b' }] },
      { id: 'future', kind: 'OWN_CHANNELS', publisherChannelIds: ['b'], scheduledAt: new Date('2026-12-20'), targets: [{ telegramChannelId: 'a', inviteLinkId: 'two' }], placementPostIds: [] },
      { id: 'same', kind: 'OWN_CHANNELS', publisherChannelIds: ['a'], scheduledAt: start, targets: [{ telegramChannelId: 'a', inviteLinkId: 'three' }], placementPostIds: [] },
    ]) },
    mutualPromotionFolderParticipant: { findMany: jest.fn().mockResolvedValue([]) },
    telegramManagedPost: { findMany: jest.fn().mockResolvedValue([{ id: 'post' }]) },
    telegramInviteLink: { findMany: jest.fn().mockResolvedValue([{ id: 'one', createsJoinRequest: true, requestedCount: 3, requestedObserved: true, requestedObservedAt: now, telegramCreatedAt: start }]) },
  };
  const result = await readPostcardResult(prisma as never, 'w', [{ id: 'a', title: 'Postcards' }], { from: start, to: now }, now, 'UTC');
  expect(result).toMatchObject({ waiting: 3, missingPromotions: 1 });
});

it('takes what waited before the test from the last earlier snapshot, or shows nothing', async () => {
  const start = new Date('2026-12-12T00:00:00Z'), now = new Date('2026-12-15T12:00:00Z');
  const snapshots = jest.fn().mockResolvedValue([{ inviteLinkId: 'old', requestedCount: 33 }]);
  const link = { createsJoinRequest: true, requestedObserved: true, requestedObservedAt: now };
  const prisma = {
    telegramChannel: { findMany: jest.fn().mockResolvedValue([]) },
    telegramChannelAudienceSnapshot: { findFirst: jest.fn().mockResolvedValue(null) },
    crossPromotionPlan: { findMany: jest.fn().mockResolvedValue([
      { id: 'p', scheduledAt: start, targets: [{ telegramChannelId: 'a', inviteLinkId: 'old' }, { telegramChannelId: 'a', inviteLinkId: 'new' }], placementPostIds: [{ managedPostId: 'post', telegramChannelId: 'b' }] },
    ]) },
    mutualPromotionFolderParticipant: { findMany: jest.fn().mockResolvedValue([]) },
    telegramManagedPost: { findMany: jest.fn().mockResolvedValue([{ id: 'post' }]) },
    telegramInviteLink: { findMany: jest.fn().mockResolvedValue([
      { ...link, id: 'old', requestedCount: 50, telegramCreatedAt: new Date('2026-12-01') },
      { ...link, id: 'new', requestedCount: 41, telegramCreatedAt: new Date('2026-12-13') },
    ]) },
    telegramInviteLinkSnapshot: { findMany: snapshots },
  };
  const read = () => readPostcardResult(prisma as never, 'w', [{ id: 'a', title: 'Postcards' }], { from: start, to: now }, now, 'UTC');
  expect(await read()).toMatchObject({ waiting: 91, beforeStart: 33 });
  expect(snapshots).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ inviteLinkId: { in: ['old'] }, syncedAt: { lte: start } }) }));
  snapshots.mockResolvedValue([]);
  expect(await read()).toMatchObject({ waiting: 91, beforeStart: null });
});
