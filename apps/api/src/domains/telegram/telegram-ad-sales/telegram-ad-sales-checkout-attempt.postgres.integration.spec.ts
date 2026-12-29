import { randomUUID } from 'node:crypto';
import { AD_SALE_CHECKOUT_KEY_USED } from '@telegram-system/shared';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  PrismaClient,
  TelegramAdPricingMode,
  type Prisma,
} from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { WorkspaceJobRegistry } from '../../operations/workspace-jobs/workspace-job-registry.service';
import { WorkspaceJobRunner } from '../../operations/workspace-jobs/workspace-job-runner.service';
import { WorkspaceJobsService } from '../../operations/workspace-jobs/workspace-jobs.service';
import type { CreateTelegramAdSaleCheckoutDto } from './dto';
import { TelegramAdSaleCheckoutJob } from './telegram-ad-sale-checkout-job';
import { TelegramAdSalesCheckoutAdmissionService } from './telegram-ad-sales-checkout-admission.service';
import { TelegramAdSalesCheckoutService } from './telegram-ad-sales-checkout.service';
import { TelegramAdSalesService } from './telegram-ad-sales.service';

const connectionString = process.env.AD_SALES_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Ad sale checkout attempts in PostgreSQL (#9854)', () => {
  let db: PrismaClient;

  beforeAll(() => {
    const url = new URL(connectionString!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !/^\/ad_sales_qa_[a-zA-Z0-9_]+$/.test(url.pathname)
    )
      throw new Error(
        'Checkout integration requires an explicitly named localhost ad_sales_qa_* scratch database',
      );
    db = testPrismaClient({ adapter: new PrismaPg({ connectionString }) });
  });
  afterAll(() => db?.$disconnect());

  const cleanups: (() => Promise<unknown>)[] = [];
  afterEach(async () => {
    for (const cleanup of cleanups.splice(0)) await cleanup();
  });

  /** The real checkout and sales services over the database; only Telegram and the rates are replaced. */
  async function fixture() {
    const user = await db.user.create({
      data: {
        email: `checkout-qa-${randomUUID()}@example.invalid`,
        passwordHash: 'fixture',
        name: 'Synthetic QA',
      },
    });
    const { id: workspaceId } = await db.workspace.create({
      data: {
        name: 'Checkout QA',
        primaryCurrency: 'UAH',
        timezone: 'Europe/Warsaw',
      },
    });
    cleanups.push(async () => {
      await db.telegramAdSalePayment.deleteMany({ where: { workspaceId } });
      await db.transaction.deleteMany({ where: { workspaceId } });
      await db.workspace.delete({ where: { id: workspaceId } });
      await db.user.delete({ where: { id: user.id } });
    });
    const { id: assignedMemberId } = await db.workspaceMember.create({
      data: { workspaceId, userId: user.id, role: 'owner' },
    });
    const account = await db.account.create({
      data: { workspaceId, name: 'QA cash', currency: 'UAH' },
    });
    const channel = await db.telegramChannel.create({
      data: { workspaceId, title: 'Synthetic test channel' },
    });
    await db.transactionCategory.create({
      data: {
        workspaceId,
        key: 'channel_advertising_revenue',
        name: 'Ad revenue',
        type: 'income',
      },
    });
    const telegram = { creates: true, schedules: true, calls: 0 };
    const createManagedPost = (
      _userId: string,
      telegramChannelId: string,
      { title }: { title: string },
      {
        onCreated,
      }: {
        onCreated: (
          tx: Prisma.TransactionClient,
          postId: string,
        ) => Promise<void>;
      },
    ) =>
      db.$transaction(async (tx) => {
        const post = await tx.telegramManagedPost.create({
          data: { workspaceId, telegramChannelId, title, assignedMemberId },
        });
        if (!telegram.creates) throw new Error('The storage is not available');
        await onCreated(tx, post.id);
        return post;
      });
    const none = {} as never;
    const workspace = {
      resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
      resolveAssignedMemberId: () =>
        Promise.resolve({ workspaceId, assignedMemberId }),
    } as never;
    const rates = { getRate: () => Promise.resolve(1) } as never;
    const categories = {
      ensureSystemCategories: () => Promise.resolve(),
    } as never;
    const cache = {
      clearByPrefix: () => undefined,
      clearWorkspace: () => undefined,
    } as never;
    const sales = new TelegramAdSalesService(
      db as never,
      workspace,
      none,
      cache,
      rates,
      categories,
      { createManagedPost } as never,
      {
        ensureAdvertiseSystemGroup: () => Promise.resolve({ id: 'group' }),
      } as never,
      {
        scheduleManagedPost: () => {
          telegram.calls += 1;
          return telegram.schedules
            ? Promise.resolve()
            : Promise.reject(new Error('The bot is not an admin'));
        },
      } as never,
      none,
      none,
      none,
      none,
      none,
      none,
      none,
      { sendScheduledOnce: () => Promise.resolve() } as never,
    );
    const checkout = new TelegramAdSalesCheckoutService(
      db as never,
      workspace,
      rates,
      categories,
      none,
      cache,
      sales,
    );
    const registry = new WorkspaceJobRegistry();
    const handler = new TelegramAdSaleCheckoutJob(db as never, registry, none);
    registry.register({
      kind: 'ad_sale.checkout',
      authorize: () => Promise.resolve(true),
      result: (job, failures) => handler.result(job, failures),
      run: (context) =>
        handler.run(context, { sales, channels: () => Promise.resolve([]) }),
    });
    const startRunner = () => {
      const runner = new WorkspaceJobRunner(db as never, registry, cache);
      cleanups.unshift(() => runner.drainForShutdown());
      return runner;
    };
    const jobs = new WorkspaceJobsService(
      db as never,
      workspace,
      registry,
      startRunner(),
      cache,
    );
    const admission = new TelegramAdSalesCheckoutAdmissionService(
      workspace,
      checkout,
      sales,
      jobs,
    );
    const key = randomUUID();
    const scheduledAt = new Date(Date.now() + 86_400_000).toISOString();
    const dto = (amount = 400): CreateTelegramAdSaleCheckoutDto => ({
      advertiserName: 'Synthetic client',
      settlementCurrency: 'UAH',
      placements: [
        {
          telegramChannelId: channel.id,
          scheduledAt,
          timezone: 'Europe/Warsaw',
          pricingMode: TelegramAdPricingMode.MANUAL,
          agreedPrice: amount,
          expectedViews: 100,
          recommendedPrice: 400,
          minimumPrice: 0,
          currency: 'UAH',
          managedPostDraft: { text: 'Synthetic ad' },
        },
      ],
      payment: {
        accountId: account.id,
        amount,
        currency: 'UAH',
        paidAt: '2026-12-24T10:00:00.000Z',
        idempotencyKey: key,
      },
    });
    const external = (amount = 400): CreateTelegramAdSaleCheckoutDto => ({
      ...dto(amount),
      placements: [],
      externalChannelOwner: 'Synthetic owner',
      advertiserTelegram: '@synthetic_client',
    });
    return {
      telegram,
      dto,
      external,
      send: (request: CreateTelegramAdSaleCheckoutDto) =>
        checkout.createWorkflow(user.id, request),
      attempt: () => checkout.findAttempt(workspaceId, key),
      admit: (request: CreateTelegramAdSaleCheckoutDto) =>
        admission.admit(user.id, request, key),
      retry: (id: string) => jobs.retry(user.id, id),
      startRunner,
      jobRows: () => db.workspaceJob.findMany({ where: { workspaceId } }),
      /** The only job of the workspace, once it has ended. */
      ended: async () => {
        for (let turn = 0; turn < 200; turn += 1) {
          const [job] = await db.workspaceJob.findMany({
            where: { workspaceId, status: { notIn: ['QUEUED', 'RUNNING'] } },
          });
          if (job) return job;
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        throw new Error('The job did not end');
      },
      /** Deals, payments, money movements and posts of the workspace. */
      written: async () => {
        const where = { where: { workspaceId } };
        return Promise.all([
          db.telegramAdSale.count(where),
          db.telegramAdSalePayment.count(where),
          db.transaction.count(where),
          db.telegramManagedPost.count(where),
        ]);
      },
      paid: async () =>
        (
          await db.telegramAdSalePayment.findMany({ where: { workspaceId } })
        ).map((payment) => Number(payment.amount)),
    };
  }
  const refusals = (results: PromiseSettledResult<unknown>[]) =>
    results.flatMap((result) =>
      result.status === 'rejected'
        ? [(result.reason as { response?: { code?: string } }).response?.code]
        : [],
    );

  it.each(['dto', 'external'] as const)(
    'records one paid deal for a sale sent from four tabs at once (%s)',
    async (kind) => {
      const f = await fixture();
      const results = await Promise.allSettled(
        [1, 2, 3, 4].map(() => f.send(f[kind]())),
      );
      expect(results.some((result) => result.status === 'fulfilled')).toBe(
        true,
      );
      // Whatever a tab was told, a repeat finishes the same deal.
      await f.send(f[kind]());
      expect(await f.written()).toEqual([1, 1, 1, kind === 'dto' ? 1 : 0]);
    },
  );

  it.each(['dto', 'external'] as const)(
    'refuses other answers under a used key, however often they are sent (%s)',
    async (kind) => {
      const f = await fixture();
      const [first, second] = [f[kind](400), f[kind](500)].map((request) => ({
        ...request,
        rejectReplay: true,
      }));
      const raced = await Promise.allSettled([f.send(first), f.send(second)]);
      const [paid] = await f.paid();
      expect([400, 500]).toContain(paid);
      const other = paid === 400 ? second : first;
      const repeats = await Promise.allSettled([
        f.send(other),
        f.send(other),
        f.send({ ...other, rejectReplay: undefined }),
      ]);
      expect(
        raced.filter((result) => result.status === 'fulfilled').length,
      ).toBeLessThanOrEqual(1);
      expect(refusals(repeats)).toEqual(
        Array(3).fill(AD_SALE_CHECKOUT_KEY_USED),
      );
      expect(await f.paid()).toEqual([paid]);
      expect((await f.written()).slice(0, 3)).toEqual([1, 1, 1]);
    },
  );

  it('refuses an equal sale that was sent as a new one, and repeats it when asked to', async () => {
    const f = await fixture();
    const { sale } = await f.send({ ...f.dto(), rejectReplay: true });
    const again = await Promise.allSettled([
      f.send({ ...f.dto(), rejectReplay: true }),
    ]);
    expect(refusals(again)).toEqual([AD_SALE_CHECKOUT_KEY_USED]);
    expect((await f.send(f.dto())).sale.id).toBe(sale.id);
    expect(await f.written()).toEqual([1, 1, 1, 1]);
  });

  it.each(['creates', 'schedules'] as const)(
    'names a deal whose post failed (%s), and the same request finishes it once',
    async (step) => {
      const f = await fixture();
      expect(await f.attempt()).toBeNull();
      f.telegram[step] = false;
      expect((await f.send(f.dto())).failures).toHaveLength(1);
      expect(await f.attempt()).toMatchObject({
        placements: [{ postReady: false }],
      });
      expect(await f.written()).toEqual([1, 1, 1, step === 'creates' ? 0 : 1]);
      f.telegram[step] = true;
      expect((await f.send(f.dto())).failures).toEqual([]);
      expect(await f.attempt()).toMatchObject({
        placements: [
          { scheduledAt: f.dto().placements[0].scheduledAt, postReady: true },
        ],
      });
      await f.send(f.dto());
      expect(await f.written()).toEqual([1, 1, 1, 1]);
    },
  );

  describe('as a job (#272)', () => {
    it('makes one deal, payment, job and post of a sale sent from four tabs at once', async () => {
      const f = await fixture();
      const answers = await Promise.allSettled(
        [1, 2, 3, 4].map(() => f.admit(f.dto())),
      );
      expect(answers.some((answer) => answer.status === 'fulfilled')).toBe(
        true,
      );
      // Whatever a tab was told, a repeat joins the same job.
      const joined = await f.admit(f.dto());
      expect(joined.replayed).toBe(true);

      expect(await f.ended()).toMatchObject({
        id: joined.job?.id,
        status: 'SUCCEEDED',
        payload: null,
      });
      expect(await f.jobRows()).toHaveLength(1);
      expect(await f.written()).toEqual([1, 1, 1, 1]);
      expect(f.telegram.calls).toBe(1);
    });

    it('answers a repeat after the end with the kept result and starts nothing', async () => {
      const f = await fixture();
      const first = await f.admit(f.dto());
      expect(first).toMatchObject({ replayed: false, result: null });
      await f.ended();

      const again = await f.admit(f.dto());

      const [{ id }] = first.sale.placements;
      expect(again).toMatchObject({
        replayed: true,
        sale: { id: first.sale.id },
        job: { id: first.job?.id, status: 'SUCCEEDED' },
        result: { [id]: { post: 'DONE', schedule: 'DONE' } },
      });
      expect(f.telegram.calls).toBe(1);
      expect(await f.written()).toEqual([1, 1, 1, 1]);
    });

    it.each(['creates', 'schedules'] as const)(
      'keeps a failed step (%s) until the job is retried, which finishes it once',
      async (step) => {
        const f = await fixture();
        f.telegram[step] = false;
        const { job, sale } = await f.admit(f.dto());
        await f.ended();
        const [{ id }] = sale.placements;
        // A repeat of the request is not a retry.
        expect(await f.admit(f.dto())).toMatchObject({
          job: { canRetry: true },
          result: {
            [id]:
              step === 'creates'
                ? { post: 'FAILED', schedule: 'NOT_STARTED' }
                : { post: 'DONE', schedule: 'FAILED' },
          },
        });

        f.telegram[step] = true;
        await f.retry(job!.id);

        expect(await f.ended()).toMatchObject({
          id: job!.id,
          status: 'SUCCEEDED',
          result: { [id]: { post: 'DONE', schedule: 'DONE' } },
        });
        expect(await f.written()).toEqual([1, 1, 1, 1]);
      },
    );

    it('refuses other answers under the key and leaves the first deal alone', async () => {
      const f = await fixture();
      await f.admit(f.dto(400));
      await f.ended();
      expect(refusals(await Promise.allSettled([f.admit(f.dto(500))]))).toEqual(
        [AD_SALE_CHECKOUT_KEY_USED],
      );
      expect(await f.paid()).toEqual([400]);
      expect(await f.written()).toEqual([1, 1, 1, 1]);
    });
  });
});
