import { readPostcardEvidence } from './dashboard-postcard-evidence';

describe('postcard theory observations', () => {
  it('shows both cohorts without reporting exact values for an incompletely observed source', async () => {
    const from = new Date('2026-11-01'),
      to = new Date('2026-11-30T23:59:59.999Z');
    const prisma = {
      telegramChannelAudienceSnapshot: { aggregate: jest.fn() },
    };
    const traffic = {
      periodLinkActivities: jest.fn().mockResolvedValue([
        [
          {
            channelId: 'postcard',
            kind: 'BOT',
            activity: { joined: 17, departures: 4 },
          },
          { channelId: 'postcard', kind: 'BOT', activity: undefined },
          {
            channelId: 'postcard',
            kind: 'BOT',
            knownCreatedAt: new Date('2026-12-04'),
          },
          {
            channelId: 'control',
            kind: 'MUTUAL_PROMOTION',
            activity: { joined: 2, departures: 1 },
          },
        ],
      ]),
    };
    const insights = {
      subscriberChangeForPeriod: jest.fn().mockResolvedValue([
        {
          telegramChannelId: 'postcard',
          opening: 100,
          closing: 91,
          openingAt: from,
          closingAt: to,
          partial: false,
        },
        {
          telegramChannelId: 'control',
          opening: 150,
          closing: 155,
          openingAt: from,
          closingAt: to,
          partial: false,
        },
      ]),
    };
    const result = await readPostcardEvidence(
      prisma as never,
      traffic as never,
      insights as never,
      'workspace',
      [
        { id: 'postcard', title: '💌 Улюблені листівки 💌' },
        { id: 'control', title: 'Another channel' },
      ],
      { from, to },
      new Date('2026-12-01'),
      false,
    );
    expect(result.months).toEqual([]);
    expect(
      prisma.telegramChannelAudienceSnapshot.aggregate,
    ).not.toHaveBeenCalled();
    expect(result.selected.channels).toEqual([
      {
        id: 'postcard',
        title: '💌 Улюблені листівки 💌',
        isPostcard: true,
        startSubscribers: 100,
        endSubscribers: 91,
        botJoined: null,
        botLeft: null,
        vpJoined: null,
        vpLeft: null,
      },
      {
        id: 'control',
        title: 'Another channel',
        isPostcard: false,
        startSubscribers: 150,
        endSubscribers: 155,
        botJoined: null,
        botLeft: null,
        vpJoined: 2,
        vpLeft: 1,
      },
    ]);
  });
});
