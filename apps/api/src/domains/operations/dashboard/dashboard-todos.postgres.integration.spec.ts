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
    await sale('Split sums', { days: 1, price: 1650, paid: 1649.9999999999998 });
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
});
