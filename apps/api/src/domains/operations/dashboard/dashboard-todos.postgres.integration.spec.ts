import { PrismaPg } from '@prisma/adapter-pg';
import { type Prisma, PrismaClient } from '@prisma/client';
import type { DashboardTodo } from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { DashboardTodosService } from './dashboard-todos.service';

const connectionString = process.env.DASHBOARD_TODOS_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000);
const saleId = (todo: DashboardTodo) =>
  'saleId' in todo ? `${todo.kind} ${todo.title}` : todo.kind;

type SaleFixture = {
  days?: number;
  price?: number;
  paid?: number;
  place?: Partial<Prisma.TelegramAdSalePlacementUncheckedCreateWithoutSaleInput>;
} & Partial<Omit<Prisma.TelegramAdSaleUncheckedCreateInput, 'placements'>>;

integration('dashboard to-do list in PostgreSQL', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let userId: string;
  let channelId: string;
  let accountId: string;

  beforeAll(async () => {
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(
        new URL(connectionString!).hostname,
      )
    )
      throw new Error('Local dashboard database only');
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
    const stamp = `todos-${Date.now()}`;
    ({ id: userId } = await db.user.create({
      data: { email: `${stamp}@example.test`, passwordHash: 'x', name: 'QA' },
    }));
    ({ id: workspaceId } = await db.workspace.create({
      data: { name: stamp, timezone: 'Europe/Kyiv' },
    }));
    ({ id: channelId } = await db.telegramChannel.create({
      data: { workspaceId, title: 'City' },
    }));
    ({ id: accountId } = await db.account.create({
      data: { workspaceId, name: 'Cash', currency: 'UAH' } as never,
    }));
  });
  afterAll(async () => {
    await db?.workspace.delete({ where: { id: workspaceId } });
    await db?.user.delete({ where: { id: userId } });
    await db?.$disconnect();
  });

  const sale = (
    advertiserName: string,
    { days = 1, price = 0, paid = 0, place = {}, ...data }: SaleFixture,
  ) =>
    db.telegramAdSale.create({
      data: {
        workspaceId,
        advertiserName,
        status: 'CONFIRMED',
        settlementCurrency: 'UAH',
        ...data,
        placements: {
          create: {
            workspaceId,
            telegramChannelId: channelId,
            status: 'SCHEDULED',
            scheduledAt: inDays(days),
            timezone: 'Europe/Kyiv',
            pricingMode: 'FIXED',
            expectedViews: 0,
            recommendedPrice: 0,
            minimumPrice: 0,
            agreedPrice: price,
            currency: 'UAH',
            ...place,
          },
        },
        payments: paid
          ? {
              create: {
                workspaceId,
                accountId,
                amount: paid,
                currency: 'UAH',
                amountInPrimaryCurrency: paid,
                exchangeRateToPrimary: 1,
                paidAt: new Date(),
              },
            }
          : undefined,
      },
    });
  const read = (keys: string[], isOwner = true) =>
    new DashboardTodosService(
      db as unknown as PrismaService,
      {
        require: () =>
          Promise.resolve({
            workspaceId,
            isOwner,
            permissionKeys: keys,
            featureIds: ['adSales.sales', 'advertising', 'channels'],
          }),
      } as unknown as WorkspaceAuthorizationService,
    ).todos(userId);

  it('lists debts, promotions without a post and bot posts, and nothing that is settled', async () => {
    const posted = { place: { publishedAt: inDays(-1) } };
    await sale('No amount', { days: -12, ...posted });
    await sale('Not paid', { days: -1, price: 500, ...posted });
    await sale('Leads', { days: -20, dealKind: 'LEADS', ...posted });
    await sale('Half of the leads', {
      days: -25,
      dealKind: 'LEADS',
      price: 500,
      paid: 200,
      ...posted,
    });
    // The post goes out through another service: not a thing to do.
    await sale('Paid, no post', { days: 2, price: 500, paid: 500 });
    // What came in is what the deal brought: nobody chases the last hryvnia.
    await sale('A little less', { days: 1, price: 200, paid: 199 });
    await sale('Split sums', {
      days: 1,
      price: 1650,
      paid: 1649.9999999999998,
    });
    await sale('Paid', { days: -2, price: 500, paid: 500, ...posted });
    await sale('Free', { days: -2, financeSkipped: true, ...posted });
    await sale('Cancelled', { status: 'CANCELLED' });
    await sale('Draft', { status: 'DRAFT', place: { status: 'DRAFT' } });
    await sale('Missed', { place: { status: 'MISSED' } });

    const plan = (title: string, publicationPost: object, days = 3) =>
      db.crossPromotionPlan.create({
        data: {
          workspaceId,
          createdByUserId: userId,
          kind: 'DIRECT_MUTUAL',
          title,
          targets: [],
          publicationPost,
          scheduledAt: inDays(days),
        },
      });
    await plan('VP dated', { text: '', formDraft: { date: '2099-01-01' } });
    await plan('VP undated', { text: ' ', formDraft: { date: '' } }, 4);
    await plan('VP with a post', { text: 'Ready' });
    await plan('VP in the past', { text: '' }, -3);
    await db.mutualPromotionFolder.create({
      data: {
        workspaceId,
        createdByUserId: userId,
        title: 'Folder',
        startsAt: inDays(5),
        endsAt: inDays(6),
      },
    });

    const { id: connectionId } = await db.telegramSystemBotConnection.create({
      data: { userId, telegramUserId: workspaceId, telegramChatId: '1' },
    });
    const captured = (payload: object, expires = 1, step = 'CHOOSE_CHANNEL') =>
      db.telegramSystemBotWorkflow.create({
        data: {
          connectionId,
          workspaceId,
          kind: 'POST_IMPORT',
          step,
          payload,
          expiresAt: inDays(expires),
        },
      });
    await captured({ content: { text: 'New coffee shop', imageUrls: [] } });
    await captured({ content: { text: 'Expired' } }, -1);
    await captured({ content: { text: 'Channel chosen' } }, 1, 'CONFIRM');
    await captured({});

    const { items, total } = await read([]);
    expect(items).toMatchObject([
      { kind: 'UNPAID', title: 'Not paid', partlyPaid: false, amount: '500' },
      { kind: 'UNPAID', title: 'No amount', partlyPaid: false, amount: null },
      { kind: 'UNPAID', title: 'Leads', leads: true },
      {
        kind: 'UNPAID',
        title: 'Half of the leads',
        partlyPaid: true,
        amount: '300',
      },
      { kind: 'VP_WITHOUT_POST', title: 'VP dated', folder: false },
      { kind: 'VP_WITHOUT_POST', title: 'VP undated', at: null },
      { kind: 'VP_WITHOUT_POST', title: 'Folder', folder: true },
      { kind: 'BOT_POST', text: 'New coffee shop' },
    ]);
    expect(total).toBe(8);

    // Without access to sales or advertising their items are not even counted.
    const hidden = await read(['dashboard.view'], false);
    expect(hidden.items.map(saleId)).toEqual(['BOT_POST']);
    expect(hidden.total).toBe(1);
  });

  it('reminds of an ad only where "add the post later" was chosen, until it has a post', async () => {
    const paid = { price: 500, paid: 500 };
    const later = (title: string, days: number, place = {}, more = {}) =>
      sale(title, {
        days,
        ...paid,
        place: { postPlan: 'LATER', ...place },
        ...more,
      });
    const { id } = await later('Later', 3);
    await sale('Never', { days: 3, ...paid, place: { postPlan: 'NONE' } });
    await sale('Unmarked', { days: 3, ...paid });
    await later('Cancelled place', 3, { status: 'CANCELLED' });
    await later('Missed place', 3, { status: 'MISSED' });
    await later('Out already', 0, {
      status: 'PUBLISHED',
      publishedAt: new Date(),
    });
    await later('Its day is over', -2);
    await later('Cancelled sale', 3, {}, { status: 'CANCELLED' });
    const ads = async (keys: string[] = [], isOwner = true) =>
      (await read(keys, isOwner)).items.filter(
        (todo) => todo.kind === 'AD_WITHOUT_POST',
      );

    const [todo, ...others] = await ads();
    expect(todo).toMatchObject({ saleId: id, title: 'Later', placements: 1 });
    expect(others).toEqual([]);
    expect(await ads(['dashboard.view'], false)).toEqual([]);

    // Several placements of one sale are one thing to do, counted once in the total.
    const where = { telegramAdSaleId: id };
    const before = (await read([])).total;
    const first = await db.telegramAdSalePlacement.findFirstOrThrow({ where });
    const second = await db.telegramAdSalePlacement.create({
      data: {
        ...first,
        id: undefined,
        creativeSnapshot: undefined,
        scheduledAt: inDays(2),
      },
    });
    expect(await ads()).toMatchObject([
      { saleId: id, placements: 2, at: second.scheduledAt.toISOString() },
    ]);
    expect((await read([])).total).toBe(before);

    const { id: assignedMemberId } = await db.workspaceMember.create({
      data: { workspaceId, userId } as never,
    });
    const post = await db.telegramManagedPost.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        assignedMemberId,
        title: 'Ad',
        text: 'Ad',
      },
    });
    await db.telegramAdSalePlacement.updateMany({
      where,
      data: { managedPostId: post.id },
    });
    expect(await ads()).toEqual([]);
    await db.telegramManagedPost.delete({ where: { id: post.id } });
  });

  describe('saved promotion drafts', () => {
    const draft = (
      title: string,
      data: Partial<Prisma.CrossPromotionPlanUncheckedCreateInput>,
    ) => ({
      workspaceId,
      createdByUserId: userId,
      kind: 'DIRECT_MUTUAL' as const,
      title,
      targets: [],
      publicationPost: { text: '', formDraft: { date: '' } },
      scheduledAt: inDays(1),
      ...data,
    });
    const listed = async () =>
      (await read([])).items.flatMap((todo) =>
        todo.kind === 'VP_WITHOUT_POST' && !todo.folder
          ? [{ title: todo.title, at: todo.at }]
          : [],
      );
    beforeEach(() =>
      db.crossPromotionPlan.deleteMany({ where: { workspaceId } }),
    );

    it('keeps an undated draft after its placeholder date has passed', async () => {
      const past = { scheduledAt: inDays(-3) };
      await db.crossPromotionPlan.createMany({
        data: [
          draft('Undated', past),
          draft('Dated', {
            ...past,
            publicationPost: { text: '', formDraft: { date: '2020-01-01' } },
          }),
        ],
      });
      expect(await listed()).toEqual([{ title: 'Undated', at: null }]);
    });

    it('finds an empty draft behind a hundred drafts with a post', async () => {
      await db.crossPromotionPlan.createMany({
        data: [
          ...Array.from({ length: 100 }, (_, index) =>
            draft(`Ready ${index}`, { publicationPost: { text: 'Ready' } }),
          ),
          draft('Empty', { scheduledAt: inDays(2) }),
        ],
      });
      const before = (await read([])).total;
      expect(await listed()).toEqual([{ title: 'Empty', at: null }]);
      await db.crossPromotionPlan.deleteMany({
        where: { workspaceId, title: 'Empty' },
      });
      expect((await read([])).total).toBe(before - 1);
    });

    it('counts every item behind the limit, whatever its kind', async () => {
      const before = (await read([])).total;
      const many = Array.from({ length: 101 }, (_, index) => index);
      await db.crossPromotionPlan.createMany({
        data: many.map((index) => draft(`Empty ${index}`, {})),
      });
      expect(await listed()).toHaveLength(100);
      expect((await read([])).total).toBe(before + 101);

      await db.mutualPromotionFolder.createMany({
        data: many.map((index) => ({
          workspaceId,
          createdByUserId: userId,
          title: `Many ${index}`,
          startsAt: inDays(5),
          endsAt: inDays(6),
        })),
      });
      expect((await read([])).total).toBe(before + 202);
      await db.mutualPromotionFolder.deleteMany({
        where: { workspaceId, title: { startsWith: 'Many' } },
      });

      // Paid deals without a post are not to-dos: only the drafts stay counted.
      for (const index of many)
        await sale(`Many ${index}`, { price: 5, paid: 5 });
      expect((await read([])).total).toBe(before + 101);
      await db.telegramAdSale.deleteMany({
        where: { workspaceId, advertiserName: { startsWith: 'Many' } },
      });
    });

    it('does not take empty markup for a post', async () => {
      const post = (title: string, content: object) =>
        draft(title, {
          publicationPost: { ...content, formDraft: { date: '' } },
        });
      await db.crossPromotionPlan.createMany({
        data: [
          post('A. Tags', {
            text: '<b> </b>\n<a href="https://t.me">&nbsp;</a>',
          }),
          post('B. Marks', { text: '** ** __\u00a0__' }),
          post('Bold text', { text: '<b>Hi</b>' }),
          post('Not a tag', { text: '<3' }),
          post('Emoji', { text: '<tg-emoji emoji-id="1">🔥</tg-emoji>' }),
          post('Picture', {
            text: '<b> </b>',
            imageUrls: ['https://x.test/1'],
          }),
        ],
      });
      expect((await listed()).map(({ title }) => title).sort()).toEqual([
        'A. Tags',
        'B. Marks',
      ]);
    });

    it('takes the chosen promo of an own-channels draft for its post', async () => {
      const { id: promoId } = await db.promo.create({
        data: { workspaceId, title: 'Promo', text: 'Join us' },
      });
      const channelPromo = async (archivedAt: Date | null) => {
        const { id: telegramChannelId } = await db.telegramChannel.create({
          data: { workspaceId, title: 'Promoted', archivedAt },
        });
        return db.promo.create({
          data: { workspaceId, telegramChannelId, title: 'P', text: 'Join' },
        });
      };
      const live = await channelPromo(null);
      const archived = await channelPromo(new Date());
      const own = (title: string, outboundMode: string, promo: string | null) =>
        draft(title, {
          kind: 'OWN_CHANNELS',
          targets: [{ telegramChannelId: channelId, promoId: promo }],
          publicationPost: { text: '', formDraft: { date: '', outboundMode } },
        });
      await db.crossPromotionPlan.createMany({
        data: [
          own('Promo chosen', 'PROMO', promoId),
          own('Live channel', 'PROMO', live.id),
          own('E. Archived channel', 'PROMO', archived.id),
          own('A. No promo', 'PROMO', ''),
          own('B. Deleted promo', 'PROMO', 'gone'),
          own('C. Empty custom post', 'CUSTOM', promoId),
          // The promo of a mutual promotion is what the partner publishes, not our post.
          draft('D. Mutual', {
            targets: [{ telegramChannelId: channelId, promoId }],
          }),
        ],
      });
      expect((await listed()).map(({ title }) => title).sort()).toEqual([
        'A. No promo',
        'B. Deleted promo',
        'C. Empty custom post',
        'D. Mutual',
        'E. Archived channel',
      ]);
    });
  });
});
