import { CrossPromotionPlanReadService } from './cross-promotion-plan-read.service';

const plan = (id: string) => ({
  id,
  workspaceId: 'workspace-1',
  kind: 'DIRECT_MUTUAL',
  title: id,
  advertiserId: null,
  status: 'DRAFT',
  publisherChannelIds: [],
  partnerChannelIds: [],
  targets: [],
  publicationPost: { title: '', text: '', imageUrls: [], buttonRows: [] },
  scheduledAt: new Date('2030-01-01T10:00:00Z'),
  trackingEndsAt: null,
  baselineTargetCounters: [],
  baselinePublisherSubscribers: [],
  placementPostIds: [],
  createdAt: new Date('2029-01-01'),
  updatedAt: new Date('2029-01-01'),
});

it('returns workspace channel names for pending publications in a batch', async () => {
  const pending = [
    {
      id: 'p1',
      planId: 'one',
      side: 'MINE',
      placements: [
        { telegramChannelId: 'mine', scheduledAt: '2030-01-01T10:00:00Z' },
      ],
      targetChannelId: null,
      createdAt: new Date('2029-01-01'),
    },
    {
      id: 'p2',
      planId: 'two',
      side: 'PARTNER',
      placements: [],
      targetChannelId: 'partner',
      createdAt: new Date('2029-01-01'),
    },
  ];
  const findChannels = jest.fn(
    ({ where }: { where: { workspaceId: string; id: { in: string[] } } }) =>
      Promise.resolve(
        [
          { id: 'mine', title: 'My channel', workspaceId: 'workspace-1' },
          {
            id: 'partner',
            title: 'Other workspace',
            workspaceId: 'workspace-2',
          },
        ].filter(
          (channel) =>
            channel.workspaceId === where.workspaceId &&
            where.id.in.includes(channel.id),
        ),
      ),
  );
  const findPending = jest.fn().mockResolvedValue(pending);
  const service = new CrossPromotionPlanReadService({
    crossPromotionPendingPlacement: { findMany: findPending },
    workspaceJob: { findMany: jest.fn().mockResolvedValue([]) },
    telegramChannel: { findMany: findChannels },
    promo: { findMany: jest.fn().mockResolvedValue([]) },
    telegramInviteLink: { findMany: jest.fn().mockResolvedValue([]) },
    telegramInviteLinkSnapshot: {
      findMany: jest.fn().mockResolvedValue([]),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    telegramChannelAudienceSnapshot: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    telegramManagedPost: { findMany: jest.fn().mockResolvedValue([]) },
  } as never);
  const result = await service.shapeMany('workspace-1', [
    plan('one'),
    plan('two'),
  ] as never);
  expect(result[0].pendingPlacements[0]).toMatchObject({
    channelTitles: { mine: 'My channel' },
  });
  expect(result[1].pendingPlacements[0]).toMatchObject({ channelTitles: {} });
  expect(findChannels).toHaveBeenCalledTimes(2);
  expect(findChannels.mock.calls[1][0].where).toEqual({
    workspaceId: 'workspace-1',
    id: { in: ['mine', 'partner'] },
  });
  findChannels.mockClear();
  findPending.mockResolvedValue([]);
  await service.shapeMany('workspace-1', [plan('one')] as never);
  expect(findChannels).toHaveBeenCalledTimes(1);
});
