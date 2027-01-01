import { PrismaPg } from '@prisma/adapter-pg';
import type { Prisma } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { ForbiddenException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AgentRunContext } from '../agents/agent-registry';
import { SalesAgentDataService } from './sales-agent-data.service';
import { SalesAgentPlanController } from './sales-agent-plan.controller';
import { SalesAgentPlanService } from './sales-agent-plan.service';
import { SalesAgentWorker } from './sales-agent.worker';

const url = process.env.AI_USAGE_TEST_DATABASE_URL;
jest.setTimeout(30_000);
const DAY = 86_400_000;
// Noon keeps «in two days» on one calendar day, whenever the test runs.
const now = new Date('2030-01-01T12:00:00.000Z');
const at = (days: number, hours = 0) =>
  new Date(now.getTime() + days * DAY + hours * 3_600_000);

(url ? describe : describe.skip)('sales agent on PostgreSQL', () => {
  const prisma = testPrismaClient({
    adapter: new PrismaPg({ connectionString: url ?? 'postgresql://unused' }),
  });
  const workspaceId = `sales-${randomUUID()}`;
  const other = `${workspaceId}-other`;
  const control = { requestRun: jest.fn() };
  const plan = new SalesAgentPlanService(prisma as never, control as never);
  const data = new SalesAgentDataService(prisma as never);
  const worker = new SalesAgentWorker(prisma as never, data, plan);
  const run = () =>
    worker.run({
      workspaceId,
      now,
      trigger: 'SCHEDULE',
      dryRun: false,
      assertActive: () => Promise.resolve(),
      complete: () => Promise.resolve(),
    } as unknown as AgentRunContext);
  const lines = async () =>
    Object.fromEntries(
      (await plan.items(workspaceId)).map(({ title, status }) => [
        title,
        status,
      ]),
    );

  const channel = (id: string, workspace = workspaceId, limit?: number) =>
    prisma.telegramChannel.create({
      data: {
        id: `${workspaceId}-${id}`,
        workspaceId: workspace,
        title: id,
        telegramChatId: `${workspaceId}-${id}`,
        adProducts: {
          create: {
            workspaceId: workspace,
            name: '1/24',
            defaultPricingMode: 'FIXED',
            currency: 'UAH',
          },
        },
        ...(limit
          ? {
              adSchedulePolicy: {
                create: {
                  workspaceId: workspace,
                  timezone: 'UTC',
                  maxAdsPerDay: limit,
                  minHoursBetweenAds: 0,
                  minDaysBetweenAds: 0,
                  slotStrategy: 'BEFORE_ORGANIC_POST',
                },
              },
            }
          : {}),
      },
    });
  const sale = (
    client: string,
    channelId: string,
    when: Date,
    over: Partial<Prisma.TelegramAdSaleUncheckedCreateInput> = {},
    status: 'SCHEDULED' | 'PUBLISHED' | 'CANCELLED' = 'SCHEDULED',
  ) =>
    prisma.telegramAdSale.create({
      data: {
        workspaceId,
        advertiserName: client,
        settlementCurrency: 'UAH',
        status: 'CONFIRMED',
        ...over,
        placements: {
          create: {
            workspaceId: over.workspaceId ?? workspaceId,
            telegramChannelId: `${workspaceId}-${channelId}`,
            status,
            scheduledAt: when,
            timezone: 'UTC',
            pricingMode: 'FIXED',
            expectedViews: 0,
            recommendedPrice: 100,
            minimumPrice: 100,
            agreedPrice: 100,
            currency: 'UAH',
          },
        },
      },
    });

  beforeAll(async () => {
    await prisma.workspace.createMany({
      data: [workspaceId, other].map((id) => ({
        id,
        name: 'Sales',
        timezone: 'UTC',
      })),
    });
    await channel('busy');
    await channel('roomy', workspaceId, 2);
    await channel('empty');
    await channel('foreign', other);
  });
  beforeEach(async () => {
    await prisma.telegramAdSale.deleteMany({
      where: { workspaceId: { in: [workspaceId, other] } },
    });
    await prisma.agentPlanItem.deleteMany({ where: { workspaceId } });
  });
  afterAll(async () => {
    await prisma.telegramAdSale.deleteMany({
      where: { workspaceId: { in: [workspaceId, other] } },
    });
    await prisma.workspace.deleteMany({
      where: { id: { in: [workspaceId, other] } },
    });
    await prisma.$disconnect();
  });

  it('counts live ads of its own workspace and the limit of each channel', async () => {
    await sale('A', 'busy', at(5));
    await sale('B', 'busy', at(5, 1));
    await sale('Cancelled', 'busy', at(5, 2), {}, 'CANCELLED');
    await sale('Elsewhere', 'busy', at(5, 3), { externalChannelOwner: 'X' });
    await sale('C', 'roomy', at(5));
    await sale('D', 'roomy', at(5, 1));
    await sale('Stranger', 'foreign', at(5), { workspaceId: other });
    const { loads } = await data.snapshot(workspaceId, now);
    expect(
      loads.map(({ channel: { title }, total, overloaded }) => [
        title,
        total,
        overloaded,
      ]),
    ).toEqual([
      ['busy', 2, ['2030-01-06']],
      ['roomy', 2, []],
      ['empty', 0, []],
    ]);
  });

  it('asks only direct clients whose payment is not recorded', async () => {
    const paid = await sale('Paid', 'roomy', at(1));
    const voided = await sale('Voided', 'roomy', at(2));
    await sale('Unpaid', 'busy', at(1));
    await sale('Later', 'busy', at(10));
    await sale('Market', 'busy', at(1), { origin: 'TELEGA_IO' });
    await sale('Free of finance', 'busy', at(1), { financeSkipped: true });
    await sale('Leads', 'busy', at(1), { dealKind: 'LEADS' });
    const account = await prisma.account.create({
      data: { workspaceId, name: 'Card', currency: 'UAH' },
    });
    const pay = async (saleId: string, status: 'ACTIVE' | 'VOIDED') => {
      const transaction = await prisma.transaction.create({
        data: {
          workspaceId,
          accountId: account.id,
          type: 'income',
          category: 'ads',
          amount: 100,
          currency: 'UAH',
          amountInPrimaryCurrency: 100,
          exchangeRateToPrimary: 1,
          date: now,
        },
      });
      await prisma.telegramAdSalePayment.create({
        data: {
          workspaceId,
          telegramAdSaleId: saleId,
          accountId: account.id,
          transactionId: transaction.id,
          amount: 100,
          currency: 'UAH',
          amountInPrimaryCurrency: 100,
          exchangeRateToPrimary: 1,
          paidAt: now,
          status,
        },
      });
    };
    await pay(paid.id, 'ACTIVE');
    await pay(voided.id, 'VOIDED');
    const { unpaid } = await data.snapshot(workspaceId, now);
    expect(unpaid).toEqual([
      {
        client: 'Unpaid',
        amounts: [{ amount: 100, currency: 'UAH' }],
        at: at(1),
      },
      {
        client: 'Voided',
        amounts: [{ amount: 100, currency: 'UAH' }],
        at: at(2),
      },
    ]);
  });

  it('advises without touching a deal, and a decision starts nothing', async () => {
    await sale('A', 'busy', at(5));
    const late = await sale('B', 'busy', at(5, 1));
    const deals = () =>
      prisma.telegramAdSale.findMany({
        where: { workspaceId },
        include: { placements: true },
        orderBy: { id: 'asc' },
      });
    const before = await deals();
    await run();
    const title = 'Перенести рекламу «B» с 6 января, 13:00 в канале «busy»';
    expect(await lines()).toEqual({ [title]: 'PROPOSED' });
    const [first] = await plan.items(workspaceId);

    // A second day keeps the same line, so a page opened yesterday still works.
    await run();
    expect((await plan.items(workspaceId)).map(({ id }) => id)).toEqual([
      first.id,
    ]);
    await plan.decide(workspaceId, 'owner', first.id, 'ACCEPT');
    await run();
    expect(await lines()).toEqual({ [title]: 'ACCEPTED' });
    expect(await deals()).toEqual(before);
    expect(control.requestRun).not.toHaveBeenCalled();
    expect(late.status).toBe('CONFIRMED');
  });

  it('takes back unanswered advice when its reason has gone', async () => {
    await sale('A', 'busy', at(5));
    const late = await sale('B', 'busy', at(5, 1));
    await run();
    expect(Object.values(await lines())).toEqual(['PROPOSED']);
    await prisma.telegramAdSalePlacement.updateMany({
      where: { telegramAdSaleId: late.id },
      data: { scheduledAt: at(7) },
    });
    await run();
    expect(await lines()).toEqual({});
  });

  it('shows the plan only to the owner', async () => {
    const controller = new SalesAgentPlanController(
      {
        require: () => Promise.resolve({ workspaceId, isOwner: false }),
      } as never,
      plan,
    );
    await expect(controller.list({ sub: 'member' } as never)).rejects.toThrow(
      ForbiddenException,
    );
  });
});
