import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { readDashboardCalendar } from './telegram-dashboard-calendar';
import { protectedHistoryQuery } from './telegram-dashboard-protected-history';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

const from = new Date('2026-03-10T00:00:00.000Z');
const to = new Date('2026-03-11T00:00:00.000Z');
const at = (time: string) => new Date(`2026-03-10T${time}Z`);

type PlanNode = {
  'Subplan Name'?: string;
  'Actual Rows': number;
  'Actual Loops': number;
  Plans?: PlanNode[];
};
const nodes = (plan: PlanNode): PlanNode[] => [
  plan,
  ...(plan.Plans ?? []).flatMap(nodes),
];

integration('rights on the day board calendar in PostgreSQL', () => {
  let db: PrismaClient;
  beforeAll(() => {
    const target = new URL(connectionString!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname))
      throw new Error('Local test database only');
    db = testPrismaClient({ adapter: new PrismaPg({ connectionString }) });
  });
  afterAll(async () => db?.$disconnect());

  it('returns the complete visible leads deal across channels and dates, only with sales rights', async () => {
    const workspace = await db.workspace.create({
      data: { name: 'Leads composition QA' },
    });
    try {
      const channels = await Promise.all(
        ['One', 'Two', 'Cancelled', 'Missed', 'Draft'].map((title) =>
          db.telegramChannel.create({
            data: { workspaceId: workspace.id, title },
          }),
        ),
      );
      const sale = await db.telegramAdSale.create({
        data: {
          workspaceId: workspace.id,
          advertiserName: 'Client',
          settlementCurrency: 'UAH',
          dealKind: 'LEADS',
        },
      });
      const network = await db.telegramChannelNetwork.create({
        data: { workspaceId: workspace.id, name: 'Network' },
      });
      await db.telegramChannelNetworkMember.create({
        data: {
          workspaceId: workspace.id,
          networkId: network.id,
          telegramChannelId: channels[0].id,
        },
      });
      for (const [index, channel] of channels.entries()) {
        await db.telegramAdSalePlacement.create({
          data: {
            workspaceId: workspace.id,
            telegramAdSaleId: sale.id,
            telegramChannelId: channel.id,
            telegramChannelNetworkId: index === 0 ? network.id : null,
            scheduledAt: new Date(+at('10:00:00') + index * 86400000),
            timezone: 'UTC',
            pricingMode: 'MANUAL',
            expectedViews: 1,
            recommendedPrice: 1,
            minimumPrice: 1,
            agreedPrice: 1,
            currency: 'UAH',
            status: (
              [
                'SCHEDULED',
                'SCHEDULED',
                'CANCELLED',
                'MISSED',
                'DRAFT',
              ] as const
            )[index],
          },
        });
      }
      const read = (sales: boolean) =>
        readDashboardCalendar(
          db as unknown as PrismaService,
          workspace.id,
          { [channels[0].id]: [] },
          { from: from.toISOString(), to: to.toISOString() },
          { sales, promotions: false },
        );
      const visible = await read(true);
      expect(visible.placements).toHaveLength(1);
      expect(visible.dealCompositions).toEqual([
        {
          adSaleId: sale.id,
          // CRM treats every non-cancelled placement as part of the deal.
          channelIds: [
            channels[0].id,
            channels[1].id,
            channels[3].id,
            channels[4].id,
          ].sort(),
          networkAssignments: [
            { channelId: channels[0].id, networkId: network.id },
          ],
        },
      ]);
      const hidden = await read(false);
      expect(hidden.placements).toEqual([]);
      expect(hidden.dealCompositions).toBeUndefined();
    } finally {
      await db.workspace.delete({ where: { id: workspace.id } });
    }
  });

  it('finds the sale or VP behind a Telegram message whatever its own dates are', async () => {
    const { id: workspaceId } = await db.workspace.create({
      data: { name: 'Board rights QA' },
    });
    const user = await db.user.create({
      data: {
        email: `board-rights-${workspaceId}@example.test`,
        passwordHash: '-',
        name: 'QA',
      },
    });
    try {
      const member = await db.workspaceMember.create({
        data: { workspaceId, userId: user.id },
      });
      const channel = await db.telegramChannel.create({
        data: { workspaceId, title: 'Fixture' },
      });
      const telegramChannelId = channel.id;
      const vpGroup = await db.postGroup.create({
        data: {
          workspaceId,
          telegramChannelId,
          title: 'VP',
          isSystem: true,
          systemKey: 'MUTUAL_PROMOTION',
          createdByMemberId: member.id,
        },
      });
      let number = 0;
      const message = (text: string, postDate: Date, album?: string) =>
        db.telegramPost.create({
          data: {
            workspaceId,
            telegramChannelId,
            telegramMessageId: String(++number),
            postDate,
            text,
            rawMessage: album ? { groupedId: album } : undefined,
          },
        });
      const managed = (title: string, data: object = {}) =>
        db.telegramManagedPost.create({
          data: {
            workspaceId,
            telegramChannelId,
            title,
            assignedMemberId: member.id,
            status: 'PUBLISHED',
            ...data,
          },
        });
      const sale = await db.telegramAdSale.create({
        data: {
          workspaceId,
          advertiserName: 'Secret advertiser',
          settlementCurrency: 'UAH',
        },
      });
      // Every sale here is dated a week before the range.
      const placement = (data: object) =>
        db.telegramAdSalePlacement.create({
          data: {
            workspaceId,
            telegramAdSaleId: sale.id,
            telegramChannelId,
            scheduledAt: new Date('2026-03-03T10:00:00.000Z'),
            timezone: 'UTC',
            pricingMode: 'MANUAL',
            expectedViews: 1,
            recommendedPrice: 1,
            minimumPrice: 1,
            agreedPrice: 1,
            currency: 'UAH',
            status: 'PUBLISHED',
            ...data,
          },
        });

      const first = await message('First of the day', from);
      await message('News', at('09:00:00'));
      // A VP that lost its publication time is known by its message number alone.
      const lost = await message('VP by number', at('10:10:03'));
      await managed('Lost VP', {
        groupId: vpGroup.id,
        telegramMessageIds: [lost.telegramMessageId],
      });
      const direct = await message('Sale by message', at('14:10:02'));
      await placement({ telegramPostId: direct.id });
      // A post of an ordinary group whose sale or VP names the same message, not the post.
      const shared = await message('Shared sale', at('12:00:00'));
      await managed('Shared sale post', {
        telegramPostId: shared.id,
        publishedAt: at('12:00:00'),
      });
      await placement({ telegramPostId: shared.id });
      const twin = await message('Twin VP', at('13:00:00'));
      await managed('Lost twin VP', {
        groupId: vpGroup.id,
        telegramMessageIds: [twin.telegramMessageId],
      });
      await managed('VP twin post', {
        telegramMessageIds: [twin.telegramMessageId],
        publishedAt: at('13:00:00'),
      });
      const soldPost = await managed('Sale by post', {
        publishedAt: at('16:00:00'),
      });
      await placement({ managedPostId: soldPost.id });
      // An album over the start of the range: the linked half is a second before it.
      const linkedHalf = await message(
        'VP album, before',
        new Date(+from - 1000),
        'album',
      );
      await message('VP album, after', new Date(+from + 1000), 'album');
      await managed('Album VP', {
        groupId: vpGroup.id,
        telegramPostId: linkedHalf.id,
      });
      await message('First of the next day', to);
      // A VP and a sale whose own dates are half a year away from the message they name.
      const moved = await message('Moved VP', at('17:00:07'));
      await managed('Moved VP post', {
        groupId: vpGroup.id,
        telegramMessageIds: [moved.telegramMessageId],
        publishedAt: new Date('2025-09-10T17:00:00.000Z'),
      });
      const movedSale = await message('Moved sale', at('17:30:08'));
      await placement({
        telegramPostId: movedSale.id,
        scheduledAt: new Date('2025-09-10T17:30:00.000Z'),
        publishedAt: new Date('2025-09-10T17:30:00.000Z'),
      });
      // Months of history: other sales and VPs of the same channel, each with its own message.
      for (let day = 1; day <= 40; day++) {
        const old = await message(
          'Old',
          new Date(+from - (day + 30) * 86400000),
        );
        await managed('Old VP', {
          groupId: vpGroup.id,
          telegramMessageIds: [old.telegramMessageId],
          publishedAt: old.postDate,
        });
        await placement({ telegramPostId: old.id });
      }

      const slot = (time: string) => ({
        slotId: time,
        scheduledAt: at(`${time}:00`).toISOString(),
        title: '',
        kind: 'AD' as const,
        isOptional: false,
        time,
        timezone: 'UTC',
        state: 'PAST' as const,
        postId: null,
        postTitle: null,
      });
      const read = (sales: boolean, promotions: boolean) =>
        readDashboardCalendar(
          db as unknown as PrismaService,
          workspaceId,
          {
            [telegramChannelId]: [slot('10:10'), slot('14:10'), slot('18:10')],
          },
          { from: from.toISOString(), to: to.toISOString() },
          { sales, promotions },
        );
      const titles = async (sales: boolean, promotions: boolean) =>
        (await read(sales, promotions)).publications.map((row) => row.title);
      const ordinary = ['First of the day', 'News'];

      const hidden = await read(false, false);
      // The range is [from, to): its first instant is in, the next day's first is not.
      expect(hidden.publications.map((row) => [row.id, row.title])).toEqual([
        [first.id, 'First of the day'],
        [expect.any(String), 'News'],
      ]);
      expect(hidden.adSlotsByChannel[telegramChannelId]).toMatchObject([
        { slotId: '10:10', state: 'OCCUPIED', postId: null, postTitle: null },
        { slotId: '14:10', state: 'OCCUPIED', postId: null, postTitle: null },
        { slotId: '18:10', state: 'PAST' },
      ]);
      expect(hidden.placements).toEqual([]);
      expect(JSON.stringify(hidden)).not.toMatch(/VP|Sale|Moved|Secret/);
      expect(JSON.stringify(hidden)).not.toMatch(
        /10:10:03|12:00:00|13:00:00|14:10:02|16:00:00|17:00:07|17:30:08/,
      );

      // Each right opens its own kind and nothing of the other.
      expect(await titles(false, true)).toEqual([
        ordinary[0],
        'VP album, after',
        ordinary[1],
        'VP by number',
        'VP twin post',
        'Moved VP',
      ]);
      expect(await titles(true, false)).toEqual([
        ...ordinary,
        'Shared sale post',
        'Sale by message',
        'Sale by post',
        'Moved sale',
      ]);
      expect(await titles(true, true)).toEqual([
        ordinary[0],
        'VP album, after',
        ordinary[1],
        'VP by number',
        'Shared sale post',
        'VP twin post',
        'Sale by message',
        'Sale by post',
        'Moved VP',
        'Moved sale',
      ]);

      // Of the whole history only the links of the messages in the range are taken.
      const [{ 'QUERY PLAN': plan }] = await db.$queryRaw<
        { 'QUERY PLAN': { Plan: PlanNode }[] }[]
      >`EXPLAIN (ANALYZE, FORMAT JSON) ${protectedHistoryQuery(workspaceId, [telegramChannelId], from, to, [])}`;
      const numbered = nodes(plan[0].Plan).filter(
        (node) => node['Subplan Name'] === 'CTE numbered',
      );
      // Lost VP, lost twin VP, VP twin and moved VP, found in one pass; forty old ones left out.
      expect(numbered).toMatchObject([{ 'Actual Rows': 4, 'Actual Loops': 1 }]);
    } finally {
      await db.workspace.delete({ where: { id: workspaceId } });
      await db.user.delete({ where: { id: user.id } });
    }
  });
});
