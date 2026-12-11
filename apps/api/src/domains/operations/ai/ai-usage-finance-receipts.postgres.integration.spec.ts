import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import type { AiUsageFilter } from '@telegram-system/shared';
import { AiUsageReadService } from './ai-usage-read.service';

const connectionString = process.env.AI_USAGE_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

/** The fields the Finance product stores for one terminal OpenAI receipt. */
const receipt = {
  feature: 'AI_INPUT',
  provider: 'OPENAI' as const,
  model: 'gpt-5-mini',
  pricingVersion: 'openai-2026-08-22',
  latencyMs: 900,
};

integration('Finance bot receipts in the admin AI usage dashboard', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let otherWorkspaceId: string;
  const dashboard = (query: AiUsageFilter = {}) =>
    new AiUsageReadService(
      db as never,
      { require: () => Promise.resolve({ workspaceId }) } as never,
      { models: () => [{ modelId: receipt.model }] } as never,
    ).dashboard('admin', query);

  beforeAll(async () => {
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(
        new URL(connectionString!).hostname,
      )
    )
      throw new Error(
        'AI usage integration tests require a localhost database',
      );
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
    [workspaceId, otherWorkspaceId] = await Promise.all(
      ['AI usage QA', 'AI usage QA other'].map(async (name) => {
        const { id } = await db.workspace.create({ data: { name } });
        return id;
      }),
    );
    const now = new Date();
    await db.aiUsageDaily.create({
      data: {
        workspaceId,
        day: new Date(now.toISOString().slice(0, 10)),
        category: 'SUPPORT_ASSISTANT',
        provider: 'openai',
        model: 'workspace-model',
        status: 'SUCCEEDED',
        requests: 1,
        pricedRequests: 1,
        knownCost: '0.01',
      },
    });
    await db.aiUsageEvent.createMany({
      data: [
        // A bot request the provider answered: usage and price are recorded.
        {
          ...receipt,
          workspaceId,
          status: 'SUCCEEDED',
          inputTokens: 1000,
          cachedInputTokens: 200,
          outputTokens: 500,
          estimatedCostMicros: 1205,
        },
        // The provider returned an error: no usage came back, so no cost exists.
        { ...receipt, workspaceId, status: 'FAILED' },
        // The provider billed the request but its output was rejected.
        {
          ...receipt,
          workspaceId,
          status: 'FAILED',
          inputTokens: 400,
          outputTokens: 216,
          estimatedCostMicros: 532,
        },
        // An entitlement reservation still in flight, and one abandoned by a crash.
        { ...receipt, workspaceId, status: 'PENDING', latencyMs: 0 },
        {
          ...receipt,
          workspaceId,
          status: 'PENDING',
          latencyMs: 0,
          createdAt: new Date(now.getTime() - 10 * 60_000),
        },
        {
          ...receipt,
          workspaceId: otherWorkspaceId,
          status: 'SUCCEEDED',
          inputTokens: 1,
          outputTokens: 1,
          estimatedCostMicros: 999_999,
        },
      ],
    });
  });
  afterAll(async () => {
    const workspaces = [workspaceId, otherWorkspaceId].filter(Boolean);
    await db?.aiUsageEvent.deleteMany({
      where: { workspaceId: { in: workspaces } },
    });
    await db?.workspace.deleteMany({ where: { id: { in: workspaces } } });
    await db?.$disconnect();
  });

  it('counts a bot request in the totals, timeline, model and product views', async () => {
    const result = await dashboard();
    for (const totals of [result.summary.selected, result.summary.sevenDays])
      expect(totals).toMatchObject({
        requests: 6,
        errors: 2,
        pricedRequests: 3,
        knownCost: '0.011737000000',
        inputTokens: '1400',
        outputTokens: '716',
        cachedInputTokens: '200',
        totalTokens: '2116',
      });
    expect(result.timeline.reduce((sum, day) => sum + day.requests, 0)).toBe(6);
    expect(result.byModel).toContainEqual(
      expect.objectContaining({
        model: receipt.model,
        provider: 'openai',
        requests: 5,
        knownCost: '0.001737000000',
      }),
    );
    expect(result.byFeature.map(({ category }) => category)).toEqual([
      'FINANCE_BOT',
      'SUPPORT_ASSISTANT',
    ]);
    expect(result.byProduct).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          product: 'FINANCE_BOT',
          requests: 5,
          knownCost: '0.001737000000',
        }),
        expect.objectContaining({
          product: 'OTHER',
          requests: 1,
          knownCost: '0.010000000000',
        }),
      ]),
    );
    expect(result.byExecution).toEqual([
      expect.objectContaining({ source: 'PRODUCTION', requests: 6 }),
    ]);
  });

  it('keeps a provider error and an abandoned request as unknown instead of pricing them', async () => {
    const { selected } = (await dashboard()).summary;
    expect(selected.unpricedRequests).toBe(2);
    expect(selected.unknownUsageRequests).toBe(2);
    const failed = (await dashboard({ status: 'FAILED' })).summary.selected;
    expect(failed).toMatchObject({
      requests: 2,
      errors: 2,
      pricedRequests: 1,
      unpricedRequests: 1,
      knownCost: '0.000532000000',
    });
    const unknown = (await dashboard({ status: 'UNKNOWN' })).summary.selected;
    expect(unknown).toMatchObject({
      requests: 1,
      pricedRequests: 0,
      unknownUsageRequests: 1,
      knownCost: '0.000000000000',
    });
  });

  it('reads the same receipts once on every open and leaves workspace budgets alone', async () => {
    const [first, second] = [await dashboard(), await dashboard()];
    expect({ ...second, asOf: first.asOf }).toEqual(first);
    expect(first.budgets.every(({ spent }) => Number(spent) === 0)).toBe(true);
    expect(await db.aiUsageDaily.count({ where: { workspaceId } })).toBe(1);
    expect(await db.aiOperation.count({ where: { workspaceId } })).toBe(0);
  });

  it('keeps Finance out of workspace category and Sales scopes', async () => {
    for (const query of [
      { category: 'SUPPORT_ASSISTANT' },
      { scope: 'SALES' },
    ] satisfies AiUsageFilter[]) {
      const result = await dashboard(query);
      expect(result.byProduct?.map(({ product }) => product)).not.toContain(
        'FINANCE_BOT',
      );
      expect(result.summary.selected.requests).toBe(query.category ? 1 : 0);
    }
  });
});
