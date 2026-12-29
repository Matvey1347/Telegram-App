import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { readAdTopAt, readPostsUnderTops, slotsOutsideAdTops } from './telegram-ad-tops';
import { readCarriedTops } from './telegram-dashboard-carried-tops';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

// Test both sides of now for a calendar starting two hours from now.
const from = new Date(Date.now() + 2 * 3600000);
const at = (hours: number) => new Date(+from + hours * 3600000);

integration('ad tops carried into the calendar in PostgreSQL', () => {
  let db: PrismaClient;
  beforeAll(() => {
    const target = new URL(connectionString!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname))
      throw new Error('Local test database only');
    db = testPrismaClient({ adapter: new PrismaPg({ connectionString }) });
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
          status?: 'PUBLISHED' | 'CANCELLED' | 'SCHEDULED';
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
      await ad(long, {
        scheduledHours: -100,
        publishedAt: at(-100),
        minutes: 7 * 24 * 60,
      });
      await ad(long, { scheduledHours: -1, publishedAt: at(-1), minutes: 90 });
      // Another deal's top ends earlier, and is still told.
      await ad(long, {
        scheduledHours: -2,
        publishedAt: at(-2),
        minutes: 240,
        saleId: other.id,
      });
      await ad(long, {
        scheduledHours: -1,
        minutes: 99999,
        status: 'CANCELLED',
      });
      await ad(ended, { scheduledHours: -500, minutes: 72 * 60 });
      await ad(ended, {
        scheduledHours: -2,
        minutes: 600,
        publishedAt: at(-2),
        deletedAt: at(-1),
      });
      await ad(ended, { scheduledHours: 1, minutes: 600 });

      // Same promise, but only the future placement can still start on schedule.
      const future = await channel();
      await ad(future, {
        scheduledHours: -1,
        minutes: 240,
        status: 'SCHEDULED',
      });
      await ad(ended, {
        scheduledHours: -3,
        minutes: 240,
        status: 'SCHEDULED',
      });

      const rows = await readCarriedTops(
        db as unknown as PrismaService,
        workspaceId,
        [managed, native, long, ended, future],
        from,
      );

      const top = (channelId: string, adSaleId: string, hours: number) => ({
        channelId,
        adSaleId,
        until: at(hours).toISOString(),
      });
      expect(rows).toHaveLength(5);
      expect(rows).toEqual(
        expect.arrayContaining([
          top(managed, sale.id, 0.75),
          top(native, sale.id, 0.5),
          top(long, sale.id, 68),
          top(long, other.id, 2),
          top(future, sale.id, 3),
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
      expect(await free(ended, [-1.5, -1, 0.9, 1, 10.9, 11])).toEqual([11]);

      // The manual warning sees a week-long promise days after the ad went out.
      const topAt = async (telegramChannelId: string, hours: number) =>
        (
          await readAdTopAt(
            db as unknown as PrismaService,
            { workspaceId, telegramChannelId },
            at(hours),
          )
        ).startedAt;
      expect(await topAt(long, 40)).toBe(at(-100).toISOString());
      expect(await topAt(long, 0)).toBe(at(-1).toISOString());
      expect(await topAt(long, 68)).toBeNull();
      // The start itself does not push the ad down.
      expect(await topAt(long, -100)).toBeNull();
      expect(await topAt(native, 0.5)).toBeNull();

      // Selling an ad at a time whose hours on top already hold an ordinary post.
      const busy = await channel();
      await db.telegramManagedPost.create({
        data: {
          workspaceId,
          telegramChannelId: busy,
          title: 'Ordinary',
          assignedMemberId: member.id,
          status: 'SCHEDULED',
          scheduledAt: at(2),
        },
      });
      const under = async (...ads: [number, number][]) =>
        (
          await readPostsUnderTops(
            db as unknown as PrismaService,
            workspaceId,
            ads.map(([hours, minutes]) => ({
              channelId: busy,
              at: at(hours).toISOString(),
              minutes,
            })),
          )
        ).map(({ at: ad, postAt }) => [ad, postAt]);
      // Each ad of one sale is judged by its own hours; the end is exclusive.
      expect(await under([1, 60], [1.5, 60], [2, 60], [2.5, 60])).toEqual([
        [at(1.5).toISOString(), at(2).toISOString()],
        [at(2).toISOString(), at(2).toISOString()],
      ]);
      // A post sent to several channels at once is an ordinary post here.
      const shared = await db.telegramManagedPost.create({
        data: {
          workspaceId,
          telegramChannelId: busy,
          title: 'Batch',
          assignedMemberId: member.id,
          status: 'SCHEDULED',
          scheduledAt: at(5),
        },
      });
      const batch = await db.telegramPostBatch.create({
        data: { workspaceId, createdByMemberId: member.id, title: 'QA' },
      });
      const batchPost = await db.telegramPostBatchPost.create({
        data: { workspaceId, batchId: batch.id, position: 0, title: 'QA' },
      });
      await db.telegramPostBatchDelivery.create({
        data: {
          workspaceId,
          batchId: batch.id,
          batchPostId: batchPost.id,
          telegramChannelId: busy,
          managedPostId: shared.id,
          action: 'SCHEDULE',
          scheduledAt: at(5),
        },
      });
      expect(await under([4.5, 60])).toHaveLength(1);
      await db.telegramPostBatch.delete({ where: { id: batch.id } });
      // Any post holds its exact time: an ad, or a failed one that will be tried again.
      const holder = (title: string, hours: number, data: object) =>
        db.telegramManagedPost.create({
          data: {
            workspaceId,
            telegramChannelId: busy,
            title,
            assignedMemberId: member.id,
            scheduledAt: at(hours),
            ...data,
          },
        });
      const adGroup = await db.postGroup.create({
        data: {
          workspaceId,
          telegramChannelId: busy,
          title: 'Ads',
          isSystem: true,
          systemKey: 'ADVERTISE',
          createdByMemberId: member.id,
        },
      });
      await holder('Ad post', 20, { status: 'SCHEDULED', groupId: adGroup.id });
      await holder('Retried', 22, {
        status: 'FAILED',
        deliveryNextAttemptAt: at(22),
      });
      await holder('Given up', 24, { status: 'FAILED' });
      // Sold after it came out: the deal knows only its Telegram message.
      await holder('Sold later', 26, {
        status: 'PUBLISHED',
        publishedAt: at(26),
      });
      const holders = (seesAll: boolean) =>
        readPostsUnderTops(
          db as unknown as PrismaService,
          workspaceId,
          [19.5, 20, 22, 24, 26].map((hours) => ({
            channelId: busy,
            at: at(hours).toISOString(),
            minutes: 60,
          })),
          seesAll,
        );
      const row = (hours: number, postTitle: string | null) => ({
        channelId: busy,
        at: at(hours).toISOString(),
        postAt: at(hours).toISOString(),
        postTitle,
      });
      expect(await holders(true)).toEqual([
        row(20, 'Ad post'),
        row(22, 'Retried'),
        row(26, 'Sold later'),
      ]);
      // Without the rights to sales and promotions only the time is told.
      expect(await holders(false)).toEqual([
        row(20, null),
        row(22, 'Retried'),
        row(26, null),
      ]);
      // A promise longer than a month counts too.
      expect(await under([-1000, 100_000])).toHaveLength(1);
      expect(
        await readPostsUnderTops(db as unknown as PrismaService, 'other', [
          { channelId: busy, at: at(1.5).toISOString(), minutes: 60 },
        ]),
      ).toEqual([]);
    } finally {
      await db.telegramAdSalePlacement.deleteMany({ where: { workspaceId } });
      await db.telegramManagedPost.deleteMany({ where: { workspaceId } });
      await db.workspace.delete({ where: { id: workspaceId } });
      await db.user.delete({ where: { id: user.id } });
    }
  });
});
