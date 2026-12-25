import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { slotsOutsideAdTops } from './telegram-ad-tops';
import { readCarriedTops } from './telegram-dashboard-carried-tops';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

const from = new Date('2026-03-30T00:00:00.000Z');
const at = (hours: number) => new Date(+from + hours * 3600000);

integration('ad tops carried into the calendar in PostgreSQL', () => {
  let db: PrismaClient;
  beforeAll(() => {
    const target = new URL(connectionString!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname))
      throw new Error('Local test database only');
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  });
  afterAll(async () => db?.$disconnect());

  it('returns the latest running top of every deal in a channel, wherever the start was recorded', async () => {
    const workspace = await db.workspace.create({
      data: { name: 'Carried tops QA' },
    });
    const workspaceId = workspace.id;
    // A managed post has to belong to a member.
    const user = await db.user.create({
      data: {
        email: `carried-tops-${workspaceId}@example.test`,
        passwordHash: '-',
        name: 'QA',
      },
    });
    try {
      const member = await db.workspaceMember.create({
        data: { workspaceId, userId: user.id },
      });
      const sale = await db.telegramAdSale.create({
        data: { workspaceId, advertiserName: 'QA', settlementCurrency: 'UAH' },
      });
      const other = await db.telegramAdSale.create({
        data: {
          workspaceId,
          advertiserName: 'QA 2',
          settlementCurrency: 'UAH',
        },
      });
      const channel = async () =>
        (
          await db.telegramChannel.create({
            data: { workspaceId, title: 'Fixture' },
          })
        ).id;
      const ad = (
        telegramChannelId: string,
        row: {
          scheduledHours: number;
          minutes: number;
          status?: 'PUBLISHED' | 'CANCELLED';
          publishedAt?: Date;
          deletedAt?: Date;
          managedPostId?: string;
          telegramPostId?: string;
          saleId?: string;
        },
      ) => {
        const {
          scheduledHours,
          minutes,
          status = 'PUBLISHED',
          saleId = sale.id,
          ...rest
        } = row;
        return db.telegramAdSalePlacement.create({
          data: {
            ...rest,
            workspaceId,
            telegramAdSaleId: saleId,
            telegramChannelId,
            status,
            scheduledAt: at(scheduledHours),
            topDurationMinutesSnapshot: minutes,
            timezone: 'UTC',
            pricingMode: 'FIXED',
            expectedViews: 0,
            recommendedPrice: 0,
            minimumPrice: 0,
            agreedPrice: 0,
            currency: 'UAH',
          },
        });
      };
      const [managed, native, long, ended] = [
        await channel(),
        await channel(),
        await channel(),
        await channel(),
      ];
      // Planned days ago, published late yesterday: only the linked post says when.
      const post = await db.telegramManagedPost.create({
        data: {
          workspaceId,
          telegramChannelId: managed,
          title: 'Late',
          assignedMemberId: member.id,
          publishedAt: at(-0.25),
        },
      });
      await ad(managed, {
        scheduledHours: -72,
        minutes: 60,
        managedPostId: post.id,
      });
      const imported = await db.telegramPost.create({
        data: {
          workspaceId,
          telegramChannelId: native,
          telegramMessageId: '1',
          postDate: at(-0.5),
        },
      });
      await ad(native, {
        scheduledHours: -72,
        minutes: 60,
        telegramPostId: imported.id,
      });
      // A week-long promise, a shorter one beside it, and ones that do not count.
      await ad(long, { scheduledHours: -100, minutes: 7 * 24 * 60 });
      await ad(long, { scheduledHours: -1, minutes: 90 });
      // Another deal's top ends earlier, and is still told.
      await ad(long, { scheduledHours: -2, minutes: 240, saleId: other.id });
      await ad(long, {
        scheduledHours: -1,
        minutes: 99999,
        status: 'CANCELLED',
      });
      await ad(ended, { scheduledHours: -500, minutes: 72 * 60 });
      await ad(ended, {
        scheduledHours: -2,
        minutes: 600,
        deletedAt: at(-1),
      });
      await ad(ended, { scheduledHours: 1, minutes: 600 });

      const rows = await readCarriedTops(
        db as unknown as PrismaService,
        workspaceId,
        [managed, native, long, ended],
        from,
      );

      const top = (channelId: string, adSaleId: string, hours: number) => ({
        channelId,
        adSaleId,
        until: at(hours).toISOString(),
      });
      expect(rows).toHaveLength(4);
      expect(rows).toEqual(
        expect.arrayContaining([
          top(managed, sale.id, 0.75),
          top(native, sale.id, 0.5),
          top(long, sale.id, 68),
          top(long, other.id, 2),
        ]),
      );

      // The automatic choice of a slot reads the same tops, per channel.
      const free = async (
        telegramChannelId: string,
        hours: number[],
        ws = workspaceId,
      ) =>
        (
          await slotsOutsideAdTops(
            db as unknown as PrismaService,
            { workspaceId: ws, telegramChannelId },
            hours.map((hour) => ({ hour, scheduledAt: at(hour) })),
          )
        ).map(({ hour }) => hour);
      // Recorded on the linked post at -0.25 for an hour; the end is exclusive.
      expect(await free(managed, [-0.5, -0.25, 0.5, 0.75])).toEqual([
        -0.5, 0.75,
      ]);
      // Another channel's ad and another workspace do not count.
      expect(await free(native, [0.5, 1.5])).toEqual([0.5, 1.5]);
      expect(await free(managed, [0.5], 'other')).toEqual([0.5]);
      // The cancelled ad promised 99999 minutes, the deleted one ended at -1.
      expect(await free(long, [67, 68])).toEqual([68]);
      expect(await free(ended, [-1.5, -1, 0.9, 1, 10.9, 11])).toEqual([
        -1, 0.9, 11,
      ]);
    } finally {
      await db.telegramAdSalePlacement.deleteMany({ where: { workspaceId } });
      await db.telegramManagedPost.deleteMany({ where: { workspaceId } });
      await db.workspace.delete({ where: { id: workspaceId } });
      await db.user.delete({ where: { id: user.id } });
    }
  });
});
