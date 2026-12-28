import { TelegramPublicationSummaryService } from './telegram-publication-summary.service';

const channel = (id: string) => ({
  id,
  title: id,
  canPostMessages: true,
  isTest: false,
});

function setup(
  permissionKeys: string[],
  channels = [channel('a'), channel('b')],
) {
  const prisma = { $queryRaw: jest.fn().mockResolvedValue([]) };
  const authorization = {
    context: jest.fn().mockResolvedValue({
      workspaceId: 'workspace',
      permissionKeys,
      effectivePermissionKeys: permissionKeys,
      isOwner: false,
      isAdmin: false,
    }),
  };
  const catalog = { selectOptions: jest.fn().mockResolvedValue(channels) };
  return {
    prisma,
    catalog,
    service: new TelegramPublicationSummaryService(
      prisma as never,
      authorization as never,
      catalog as never,
    ),
  };
}

describe('TelegramPublicationSummaryService', () => {
  it('neither reads nor returns the price without the right to see AI costs', async () => {
    const { service, prisma } = setup(['posts.view']);
    const result = await service.read('user');
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(result).not.toHaveProperty('cost');
    expect(result.channels.map(({ id }) => id)).toEqual(['a', 'b']);
    for (const row of result.channels)
      expect(row).not.toHaveProperty('postCost');
  });

  it('identifies test channels so they do not affect the Today ordering', async () => {
    const { service } = setup(
      [],
      [
        { ...channel('a'), isTest: false },
        { ...channel('test'), isTest: true },
      ],
    );
    expect(
      (await service.read('user')).channels.map(({ isTest }) => isTest),
    ).toEqual([false, true]);
  });

  it('makes two reads for any number of channels and keeps a missing price apart from zero', async () => {
    const { service, prisma } = setup(
      ['operations.viewAiUsage'],
      ['a', 'b', 'c', 'd'].map(channel),
    );
    prisma.$queryRaw
      .mockResolvedValueOnce([
        {
          channelId: 'a',
          drafts: 3,
          scheduledByBot: 2,
          scheduledByBotUntil: new Date('2027-01-03T10:00:00Z'),
        },
      ])
      .mockResolvedValueOnce([
        {
          channelId: 'a',
          readyPosts: 4,
          unpricedReadyPosts: 0,
          knownCost: '0.8',
        },
        {
          channelId: 'b',
          readyPosts: 4,
          unpricedReadyPosts: 1,
          knownCost: '0.6',
        },
      ]);
    const result = await service.read('user');
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    expect(result.cost).toEqual({ currency: 'USD', days: 30 });
    expect(result.channels[0]).toMatchObject({
      drafts: 3,
      scheduledByBot: 2,
      scheduledByBotUntil: '2027-01-03T10:00:00.000Z',
    });
    expect(result.channels[2]).toMatchObject({
      drafts: 0,
      scheduledByBot: 0,
      scheduledByBotUntil: null,
    });
    expect(result.channels.map(({ postCost }) => postCost)).toEqual([
      { generated: 4, average: '0.2' },
      { generated: 4, average: null },
      { generated: 0, average: null },
      { generated: 0, average: null },
    ]);
  });

  it('shows only the channels the member sees and reads nothing without them', async () => {
    const { service, prisma, catalog } = setup(['operations.viewAiUsage'], []);
    expect((await service.read('user')).channels).toEqual([]);
    expect(catalog.selectOptions).toHaveBeenCalledWith('user', { owned: true });
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
});
