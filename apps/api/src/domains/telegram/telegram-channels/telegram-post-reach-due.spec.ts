import { missingReachMessageIds } from './telegram-post-reach-due';

describe('older reach age points', () => {
  it('asks only for due older posts without a genuine snapshot, in the correct workspace and channel', async () => {
    const now = new Date('2026-12-04T01:00:00Z');
    const oldPost = new Date('2026-12-02T00:00:00Z');
    const prisma = {
      telegramPost: {
        findMany: jest.fn().mockResolvedValue([
          {
            telegramMessageId: 'older-due',
            postDate: oldPost,
            metricSnapshots: [],
          },
          {
            telegramMessageId: 'null-views',
            postDate: oldPost,
            metricSnapshots: [{ collectedAt: now, viewsCount: null }],
          },
          {
            telegramMessageId: 'older-covered',
            postDate: oldPost,
            metricSnapshots: [{ collectedAt: now, viewsCount: 400 }],
          },
          {
            telegramMessageId: 'not-due',
            postDate: new Date('2026-12-03T00:00:00Z'),
            metricSnapshots: [{ collectedAt: now, viewsCount: 123 }],
          },
        ]),
      },
    };
    await expect(
      missingReachMessageIds(
        prisma as never,
        'workspace',
        'channel',
        ['recent'],
        now,
      ),
    ).resolves.toEqual(['older-due', 'null-views']);
    expect(prisma.telegramPost.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'workspace',
          telegramChannelId: 'channel',
          telegramMessageId: { notIn: ['recent'] },
        }),
        take: 1000,
      }),
    );
  });
});
