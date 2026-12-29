import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { TelegramAiPostingAnalyticsService } from './telegram-ai-posting-analytics.service';
import { TelegramPublicationSummaryService } from './telegram-publication-summary.service';
import {
  scheduledTransportSql,
  scheduledPostTransport,
} from './telegram-scheduled-post-transport';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;
const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000);

integration('publication summary in PostgreSQL', () => {
  let db: PrismaClient;
  const created: Array<{ workspaceId: string; userId: string }> = [];
  beforeAll(() => {
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(
        new URL(connectionString!).hostname,
      )
    )
      throw new Error('Local test database only');
    db = testPrismaClient({ adapter: new PrismaPg({ connectionString }) });
  });
  afterAll(async () => {
    for (const { workspaceId, userId } of created) {
      await db.workspace.delete({ where: { id: workspaceId } });
      await db.user.delete({ where: { id: userId } });
    }
    await db?.$disconnect();
  });

  async function workspace() {
    const { id: workspaceId } = await db.workspace.create({
      data: { name: 'Summary QA' },
    });
    const { id: userId } = await db.user.create({
      data: {
        email: `summary-${workspaceId}@example.test`,
        passwordHash: '-',
        name: 'QA',
      },
    });
    created.push({ workspaceId, userId });
    const member = await db.workspaceMember.create({
      data: { workspaceId, userId },
    });
    const channel = () =>
      db.telegramChannel.create({ data: { workspaceId, title: 'Fixture' } });
    const post = (
      telegramChannelId: string,
      data: Partial<Prisma.TelegramManagedPostUncheckedCreateInput> = {},
    ) =>
      db.telegramManagedPost.create({
        data: {
          workspaceId,
          telegramChannelId,
          title: 'Fixture',
          assignedMemberId: member.id,
          ...data,
        },
      });
    const generation = async (
      telegramChannelId: string,
      price: string | null,
      createdAt = new Date(),
    ) => {
      const { id } = await post(telegramChannelId, { status: 'PUBLISHED' });
      await db.telegramAiPostingGeneration.create({
        data: {
          workspaceId,
          telegramChannelId,
          managedPostId: id,
          settingsVersion: 1,
          attempts: 1,
          ideaSources: [],
          modelUsage: [],
          planningCost: '0',
          textCost: price,
          imageCost: '0.01',
          reviewCost: '0',
          createdAt,
        },
      });
    };
    const access = {
      workspaceId,
      permissionKeys: ['operations.viewAiUsage'],
      effectivePermissionKeys: ['operations.viewAiUsage'],
    };
    const authorization = {
      context: () => Promise.resolve(access),
      require: () => Promise.resolve(access),
    } as never;
    /** `visible` stands in for the catalog; a foreign id in it must still give nothing. */
    const read = (visible: string[]) =>
      new TelegramPublicationSummaryService(db as never, authorization, {
        selectOptions: () =>
          Promise.resolve(
            visible.map((id) => ({ id, title: id, canPostMessages: true })),
          ),
      } as never).read(userId);
    const analytics = (channelId: string) =>
      new TelegramAiPostingAnalyticsService(db as never, authorization).read(
        userId,
        channelId,
        {},
      );
    return { channel, post, generation, read, analytics };
  }

  it('counts drafts and future posts, each sender apart', async () => {
    const qa = await workspace();
    const { id } = await qa.channel();
    const { id: empty } = await qa.channel();
    const bot = {
      status: 'SCHEDULED',
      scheduleMode: 'LOCAL',
      botOnlySchedule: true,
      sourceType: 'BOT',
    } as const;
    const last = inHours(48);
    await qa.post(id);
    await qa.post(id);
    await qa.post(id, { ...bot, scheduledAt: inHours(2) });
    await qa.post(id, { ...bot, scheduledAt: last });
    await qa.post(id, { ...bot, scheduledAt: inHours(-2) });
    await qa.post(id, {
      status: 'SCHEDULED',
      scheduleMode: 'TELEGRAM_NATIVE',
      sourceType: 'MTPROTO',
      scheduledAt: inHours(90),
    });
    await qa.post(id, { status: 'SCHEDULED', scheduledAt: inHours(92) });
    await qa.post(id, {
      status: 'PUBLISHED',
      sourceType: 'BOT',
      scheduledAt: inHours(91),
    });
    const [row, none] = (await qa.read([id, empty])).channels;
    expect(row).toMatchObject({
      drafts: 2,
      scheduledByBot: 2,
      scheduledByBotUntil: last.toISOString(),
      scheduledInTelegram: 1,
      scheduledUnknown: 1,
    });
    expect(none).toMatchObject({
      drafts: 0,
      scheduledByBot: 0,
      scheduledByBotUntil: null,
      scheduledInTelegram: 0,
      scheduledUnknown: 0,
    });
  });

  it('gives the same price as the AI Posting page of the channel', async () => {
    const qa = await workspace();
    const [priced, partly, never] = [
      await qa.channel(),
      await qa.channel(),
      await qa.channel(),
    ].map(({ id }) => id);
    await qa.generation(priced, '0.02');
    await qa.generation(priced, '0.05', inHours(-24 * 20));
    await qa.generation(priced, '9', inHours(-24 * 31));
    await qa.generation(partly, '0.02');
    await qa.generation(partly, null);
    const { channels } = await qa.read([priced, partly, never]);
    expect(channels.map(({ postCost }) => postCost)).toEqual([
      { generated: 2, average: '0.045' },
      { generated: 2, average: null },
      { generated: 0, average: null },
    ]);
    for (const { id, postCost } of channels)
      expect((await qa.analytics(id)).costPerReadyPost).toBe(postCost!.average);
  });

  it('never counts posts of another workspace', async () => {
    const [mine, foreign] = [await workspace(), await workspace()];
    const { id } = await foreign.channel();
    await foreign.post(id);
    await foreign.generation(id, '0.02');
    expect((await mine.read([id])).channels[0]).toMatchObject({
      drafts: 0,
      scheduledByBot: 0,
      postCost: { generated: 0, average: null },
    });
  });

  it('tells the sender of a waiting post the same way in SQL and in code', async () => {
    const qa = await workspace();
    const { id: channelId } = await qa.channel();
    for (const scheduleMode of [null, 'LOCAL', 'TELEGRAM_NATIVE', 'BATCH'])
      for (const botOnlySchedule of [true, false])
        for (const sourceType of [null, 'BOT', 'MTPROTO'] as const)
          for (const telegramScheduledMessageIds of [[], ['1'], null]) {
            const { id } = await qa.post(channelId, {
              scheduleMode,
              botOnlySchedule,
              sourceType,
              telegramScheduledMessageIds: telegramScheduledMessageIds ?? [],
            });
            // The column allows NULL, though the client itself never writes it.
            if (!telegramScheduledMessageIds)
              await db.$executeRaw`UPDATE "TelegramManagedPost" SET "telegramScheduledMessageIds" = NULL WHERE id = ${id}`;
          }
    const posts = await db.telegramManagedPost.findMany({
      where: { telegramChannelId: channelId },
    });
    const inSql = await db.$queryRaw<Array<{ id: string; sender: string }>>(
      Prisma.sql`SELECT p.id, ${scheduledTransportSql} AS sender FROM "TelegramManagedPost" p WHERE p."telegramChannelId" = ${channelId}`,
    );
    expect(posts).toHaveLength(72);
    expect(new Map(inSql.map(({ id, sender }) => [id, sender]))).toEqual(
      new Map(posts.map((post) => [post.id, scheduledPostTransport(post)])),
    );
  });
});
