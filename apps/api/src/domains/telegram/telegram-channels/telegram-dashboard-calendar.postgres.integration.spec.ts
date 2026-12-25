import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { readDashboardCalendar } from './telegram-dashboard-calendar';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

const from = new Date('2026-03-10T00:00:00.000Z');
const to = new Date('2026-03-11T00:00:00.000Z');
const at = (time: string) => new Date(`2026-03-10T${time}Z`);

integration('rights on the day board calendar in PostgreSQL', () => {
  let db: PrismaClient;
  beforeAll(() => {
    const target = new URL(connectionString!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname))
      throw new Error('Local test database only');
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  });
  afterAll(async () => db?.$disconnect());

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
      expect(JSON.stringify(hidden)).not.toMatch(/VP|Sale|Secret/);

      // Each right opens its own kind and nothing of the other.
      expect(await titles(false, true)).toEqual([
        ordinary[0],
        'VP album, after',
        ordinary[1],
        'VP by number',
        'VP twin post',
      ]);
      expect(await titles(true, false)).toEqual([
        ...ordinary,
        'Shared sale post',
        'Sale by message',
        'Sale by post',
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
      ]);
    } finally {
      await db.workspace.delete({ where: { id: workspaceId } });
      await db.user.delete({ where: { id: user.id } });
    }
  });
});
