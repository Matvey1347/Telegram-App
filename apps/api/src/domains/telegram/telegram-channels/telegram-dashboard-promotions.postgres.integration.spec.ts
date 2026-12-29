import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  readDashboardPromotions,
  readUsualViews,
} from './telegram-dashboard-promotions';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('VPs on the day board in PostgreSQL', () => {
  let db: PrismaClient;
  beforeAll(() => {
    const target = new URL(connectionString!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname))
      throw new Error('Local test database only');
    db = testPrismaClient({ adapter: new PrismaPg({ connectionString }) });
  });
  afterAll(async () => db?.$disconnect());

  it('gives posts of one publication one id, the partner and the arrivals since the start', async () => {
    const { id: workspaceId } = await db.workspace.create({
      data: { name: 'Board VP QA' },
    });
    const user = await db.user.create({
      data: {
        email: `board-vp-${workspaceId}@example.test`,
        passwordHash: '-',
        name: 'QA',
      },
    });
    try {
      const channel = await db.telegramChannel.create({
        data: { workspaceId, title: 'Fixture' },
      });
      const link = await db.telegramInviteLink.create({
        data: {
          workspaceId,
          telegramChannelId: channel.id,
          name: 'Board VP',
          url: `https://t.me/+${workspaceId}`,
          joinedCount: 15,
          requestedCount: 4,
        },
      });
      const client = await db.telegramAdvertiser.create({
        data: {
          workspaceId,
          createdByUserId: user.id,
          displayName: 'Swap partner',
          telegramUsername: '@swap',
        },
      });
      const plan = (
        hours: number,
        posts: string[],
        baseline: object[],
        publicationPost: object = {},
      ) =>
        db.crossPromotionPlan.create({
          data: {
            workspaceId,
            createdByUserId: user.id,
            advertiserId: client.id,
            kind: 'DIRECT_MUTUAL',
            status: 'ACTIVE',
            title: 'VP',
            targets: [{ inviteLinkId: link.id, telegramChannelId: channel.id }],
            publicationPost: publicationPost as never,
            baselineTargetCounters: baseline as never,
            placementPostIds: posts.map((managedPostId) => ({
              managedPostId,
              publicationId: 'one',
              telegramChannelId: `channel-${managedPostId}`,
            })),
            scheduledAt: new Date(Date.now() + hours * 3600000),
          },
        });
      const counter = {
        inviteLinkId: link.id,
        joinedCount: 5,
        requestedCount: 1,
      };
      const running = await plan(-3, ['a', 'b'], [counter]);
      await db.crossPromotionPlan.update({
        where: { id: running.id },
        data: { targets: [
          { clientId: 'one', inviteLinkId: link.id, telegramChannelId: channel.id },
          { clientId: 'two', inviteLinkId: link.id, telegramChannelId: channel.id },
        ] },
      });
      await plan(-3, ['unmeasured'], []);
      await plan(
        -3,
        ['malformed'],
        [{ ...counter, requestedCount: 'unknown' }],
      );
      await plan(-3, ['absurd'], [{ ...counter, joinedCount: -2147483648 }]);
      await plan(3, ['later'], [counter]);
      const slot = (post: string, scheduledAt: string) => ({
        telegramChannelId: `channel-${post}`,
        scheduledAt,
      });
      const ten = '2026-12-24T08:10:00.000Z';
      const other = '2026-12-23T08:10:00.000Z';
      await plan(-3, ['timed', 'timed-2'], [], {
        publisherPublications: [
          { id: 'zero', placements: [slot('timed', other)] },
          { id: 'one', placements: [slot('timed', ten), slot('timed-2', ten)] },
        ],
        publisherPlacements: [slot('timed', other)],
      });
      await plan(-3, ['legacy'], [], {
        publisherPlacements: [slot('legacy', ten)],
      });
      await plan(-3, ['legacy-empty'], [], {
        publisherPublications: [],
        publisherPlacements: [slot('legacy-empty', ten)],
      });
      // The plan was edited after the post came out: its publication is gone, another repeat stays.
      await plan(-3, ['replaced'], [], {
        publisherPublications: [
          { id: 'two', placements: [slot('replaced', other)] },
        ],
        publisherPlacements: [slot('replaced', other)],
      });

      const ids = [
        'a',
        'b',
        'unmeasured',
        'malformed',
        'absurd',
        'later',
        'unknown',
        'timed',
        'timed-2',
        'legacy',
        'legacy-empty',
        'replaced',
      ];
      const prisma = db as unknown as PrismaService;
      const result = await readDashboardPromotions(prisma, workspaceId, ids);
      const partner = {
        name: 'Swap partner',
        username: 'swap',
        photoUrl: null,
      };
      expect(result.get('a')).toEqual({
        id: `${running.id}:one`,
        partner,
        arrivals: 13,
        plannedAt: null,
      });
      expect(result.get('b')).toEqual(result.get('a'));
      expect(result.get('unmeasured')?.arrivals).toBeNull();
      expect(result.get('malformed')?.arrivals).toBeNull();
      expect(result.get('absurd')?.arrivals).toBe(2147483647);
      expect(result.get('later')?.arrivals).toBeNull();
      expect(result.has('unknown')).toBe(false);
      for (const post of ['timed', 'timed-2', 'legacy', 'legacy-empty'])
        expect(result.get(post)?.plannedAt).toEqual(new Date(ten));
      expect(result.get('replaced')).toMatchObject({ plannedAt: null });
      expect((await readDashboardPromotions(prisma, 'another', ids)).size).toBe(
        0,
      );

      const audience = (hours: number, avgViewsAdjusted: number) =>
        db.telegramChannelAudienceSnapshot.create({
          data: {
            workspaceId,
            telegramChannelId: channel.id,
            avgViewsAdjusted,
            postsWindow: 30,
            collectedAt: new Date(Date.now() + hours * 3600000),
          },
        });
      await audience(-48, 10);
      await audience(-1, 827.4);
      expect(await readUsualViews(prisma, workspaceId, [channel.id])).toEqual(
        new Map([[channel.id, 827]]),
      );
    } finally {
      await db.workspace.delete({ where: { id: workspaceId } });
      await db.user.delete({ where: { id: user.id } });
    }
  });
});
