import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import type { AiUsageFilter } from '@telegram-system/shared';
import { AiUsageReadService } from './ai-usage-read.service';
import { priceAiUsage } from '../../telegram/telegram-bots/core/ai-usage-cost';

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
    db = testPrismaClient({ adapter: new PrismaPg({ connectionString }) });
    [workspaceId, otherWorkspaceId] = await Promise.all(
      ['AI usage QA', 'AI usage QA other'].map(async (name) => {
        const { id } = await db.workspace.create({ data: { name } });
        return id;
      }),
    );
    // A Finance bot with one user profile per workspace; ours also runs locally.
    const [profile, otherProfile] = await Promise.all(
      [workspaceId, otherWorkspaceId].map(async (id) => {
        const bot = await db.telegramBotIntegration.create({
          data: {
            workspaceId: id,
            label: 'Finance',
            applicationType: 'FINANCE',
          },
        });
        const user = await db.telegramBotUser.create({
          data: {
            workspaceId: id,
            botIntegrationId: bot.id,
            telegramUserId: '1',
          },
        });
        const { id: profileId } = await db.financeProfile.create({
          data: { botIntegrationId: bot.id, telegramBotUserId: user.id },
        });
        return { profileId, botIntegrationId: bot.id };
      }),
    );
    const localRuntime = await db.telegramBotRuntimeInstance.create({
      data: {
        workspaceId,
        botIntegrationId: profile.botIntegrationId,
        environment: 'LOCAL',
        botTokenEncrypted: 'fixture',
        botTokenIv: 'fixture',
        botTokenAuthTag: 'fixture',
        botTokenMasked: 'fixture',
      },
    });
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
        // Quota was reserved but the request was rejected before the provider call.
        {
          ...receipt,
          workspaceId,
          status: 'FAILED',
          latencyMs: 0,
          pricingVersion: null,
        },
        // An older receipt that carries only its profile, and one from the local bot.
        {
          ...receipt,
          profileId: profile.profileId,
          status: 'SUCCEEDED',
          inputTokens: 100,
          outputTokens: 50,
          estimatedCostMicros: 125,
        },
        {
          ...receipt,
          workspaceId,
          runtimeInstanceId: localRuntime.id,
          status: 'SUCCEEDED',
          inputTokens: 200,
          outputTokens: 100,
          estimatedCostMicros: 250,
        },
        // Another workspace's receipts, with and without a stored workspace.
        ...[{ workspaceId: otherWorkspaceId }, otherProfile].map((owner) => ({
          ...receipt,
          ...owner,
          status: 'SUCCEEDED',
          inputTokens: 1,
          outputTokens: 1,
          estimatedCostMicros: 999_999,
        })),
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

  it('separates subscription work from money on the API key and filters by it', async () => {
    const row = await db.aiUsageDaily.create({
      data: {
        workspaceId,
        day: new Date(new Date().toISOString().slice(0, 10)),
        category: 'TELEGRAM_POSTING_GENERATION',
        provider: 'chatgpt',
        model: 'subscription-model',
        status: 'SUCCEEDED',
        requests: 3,
        pricedRequests: 3,
        knownCost: '0.03',
      },
    });
    try {
      const all = await dashboard();
      expect(all.byProvider).toHaveLength(2);
      expect(all.byProvider).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ provider: 'chatgpt', requests: 3, knownCost: '0.030000000000' }),
          expect.objectContaining({ provider: 'openai', requests: 9, knownCost: '0.012112000000' }),
        ]),
      );
      const only = await dashboard({ provider: 'chatgpt' });
      expect(only.summary.selected).toMatchObject({ requests: 3, knownCost: '0.030000000000' });
    } finally {
      await db.aiUsageDaily.delete({ where: { id: row.id } });
    }
  });

  it('counts a bot request in the totals, timeline, model and product views', async () => {
    const result = await dashboard();
    for (const totals of [result.summary.selected, result.summary.sevenDays])
      expect(totals).toMatchObject({
        requests: 9,
        errors: 3,
        pricedRequests: 5,
        knownCost: '0.012112000000',
        inputTokens: '1700',
        outputTokens: '866',
        cachedInputTokens: '200',
        totalTokens: '2566',
      });
    expect(result.timeline.reduce((sum, day) => sum + day.requests, 0)).toBe(9);
    expect(result.byModel).toContainEqual(
      expect.objectContaining({
        model: receipt.model,
        provider: 'openai',
        requests: 8,
        knownCost: '0.002112000000',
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
          requests: 8,
          knownCost: '0.002112000000',
        }),
        expect.objectContaining({
          product: 'OTHER',
          requests: 1,
          knownCost: '0.010000000000',
        }),
      ]),
    );
    expect(result.byExecution).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ source: 'PRODUCTION', requests: 8 }),
        expect.objectContaining({
          source: 'LOCAL',
          requests: 1,
          knownCost: '0.000250000000',
        }),
      ]),
    );
  });

  it('records complete cached usage as priced and incomplete usage as unknown', async () => {
    const before = (await dashboard()).summary.selected;
    const ids: string[] = [];
    try {
      for (const usage of [
        { inputTokens: 1000, cachedInputTokens: 200, outputTokens: 100 },
        { inputTokens: 1000, cachedInputTokens: 200 },
        { inputTokens: 1.5, outputTokens: 100 },
      ]) {
        const row = await db.aiUsageEvent.create({
          data: {
            ...receipt,
            workspaceId,
            status: 'SUCCEEDED',
            ...priceAiUsage(receipt.model, usage),
          },
        });
        ids.push(row.id);
      }
      const after = (await dashboard()).summary.selected;
      expect(after.pricedRequests - before.pricedRequests).toBe(1);
      expect(after.unpricedRequests - before.unpricedRequests).toBe(2);
      const rows = await db.aiUsageEvent.findMany({
        where: { id: { in: ids } },
      });
      expect(
        ids.map((id) => rows.find((row) => row.id === id)?.estimatedCostMicros),
      ).toEqual([405, null, null]);
    } finally {
      await db.aiUsageEvent.deleteMany({ where: { id: { in: ids } } });
      expect(await db.aiUsageEvent.count({ where: { id: { in: ids } } })).toBe(
        0,
      );
    }
  });

  it('keeps a provider error and an abandoned request unknown, and a never-sent one out of both', async () => {
    const { selected } = (await dashboard()).summary;
    expect(selected.unpricedRequests).toBe(2);
    expect(selected.unknownUsageRequests).toBe(2);
    const failed = (await dashboard({ status: 'FAILED' })).summary.selected;
    expect(failed).toMatchObject({
      requests: 3,
      errors: 3,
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
    const running = (await dashboard({ status: 'RUNNING' })).summary.selected;
    expect(running).toMatchObject({ requests: 1, unknownUsageRequests: 0 });
  });

  it('reads the same receipts once on every open and leaves workspace budgets alone', async () => {
    const [first, second] = [await dashboard(), await dashboard()];
    expect({ ...second, asOf: first.asOf }).toEqual(first);
    expect(first.budgets.every(({ spent }) => Number(spent) === 0)).toBe(true);
    expect(await db.aiUsageDaily.count({ where: { workspaceId } })).toBe(1);
    expect(await db.aiOperation.count({ where: { workspaceId } })).toBe(0);
  });

  it('applies the model filter and keeps Finance out of workspace category and Sales scopes', async () => {
    expect(
      (await dashboard({ model: receipt.model })).summary.selected.requests,
    ).toBe(8);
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

  it('reconciles channel and mode costs in the selected workspace and period', async () => {
    const tag = crypto.randomUUID();
    const [first, second, foreign] = await Promise.all(
      [workspaceId, workspaceId, otherWorkspaceId].map((owner, index) =>
        db.telegramChannel.create({
          data: { workspaceId: owner, title: `${tag}-${index}` },
        }),
      ),
    );
    const day = new Date(new Date().toISOString().slice(0, 10));
    const yesterday = new Date(day.getTime() - 86_400_000);
    const base = {
      workspaceId,
      day,
      category: 'TELEGRAM_POSTING_IMAGE',
      provider: 'openai',
      model: tag,
      status: 'SUCCEEDED',
      requests: 1,
      pricedRequests: 1,
    };
    try {
      await db.aiUsageDaily.createMany({
        data: [
          {
            ...base,
            aiPostingChannelId: first.id,
            aiPostingMode: 'TEST',
            knownCost: '0.1',
          },
          {
            ...base,
            aiPostingChannelId: second.id,
            aiPostingMode: 'TEST',
            knownCost: '0.2',
          },
          {
            ...base,
            aiPostingChannelId: first.id,
            aiPostingMode: 'AUTOMATIC',
            knownCost: '0.3',
          },
          {
            ...base,
            aiPostingChannelId: first.id,
            aiPostingMode: 'NONE',
            knownCost: '0.01',
          },
          { ...base, knownCost: '0.04' },
          {
            ...base,
            workspaceId: otherWorkspaceId,
            aiPostingChannelId: foreign.id,
            aiPostingMode: 'TEST',
            knownCost: '9',
          },
          {
            ...base,
            day: yesterday,
            aiPostingChannelId: first.id,
            aiPostingMode: 'TEST',
            knownCost: '8',
          },
        ],
      });
      const date = day.toISOString().slice(0, 10);
      const result = await dashboard({ from: date, to: date });
      expect(result.byPostingMode).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            mode: 'TEST',
            requests: 2,
            knownCost: '0.300000000000',
          }),
          expect.objectContaining({
            mode: 'AUTOMATIC',
            requests: 1,
            knownCost: '0.300000000000',
          }),
          expect.objectContaining({
            mode: 'OTHER',
            requests: 2,
            knownCost: '0.050000000000',
          }),
        ]),
      );
      expect(result.byPostingMode).toHaveLength(3);
      expect(result.byPostingChannel).toHaveLength(4);
      expect(result.byPostingChannel).toContainEqual(
        expect.objectContaining({
          channelId: first.id,
          title: first.title,
          mode: 'TEST',
          knownCost: '0.100000000000',
        }),
      );
      expect(result.byProduct).toContainEqual(
        expect.objectContaining({
          product: 'CHANNELS',
          knownCost: '0.650000000000',
        }),
      );
    } finally {
      await db.aiUsageDaily.deleteMany({ where: { model: tag } });
      await db.telegramChannel.deleteMany({
        where: { id: { in: [first.id, second.id, foreign.id] } },
      });
    }
  });

  it('shows ordered drafts as manual, local receipts as local and holds unconfirmed money apart', async () => {
    const tag = `modes-${randomUUID()}`;
    const day = new Date('2026-11-03T00:00:00.000Z');
    const base = {
      workspaceId,
      day,
      category: 'TELEGRAM_POSTING_IMAGE',
      provider: 'openai',
      model: tag,
      status: 'SUCCEEDED',
      requests: 1,
      pricedRequests: 1,
    };
    const operation = {
      workspaceId,
      actorUserId: 'actor',
      category: 'TELEGRAM_POSTING_IMAGE',
      provider: 'openai',
      model: tag,
      mode: 'MANUAL',
      fingerprint: 'f',
      status: 'UNKNOWN',
      pricingStatus: 'UNKNOWN',
      configurationSnapshot: {},
      pricingSnapshot: {},
      deadlineAt: new Date(),
      expiresAt: new Date(Date.now() + 86_400_000),
      createdAt: day,
    };
    try {
      await db.aiUsageDaily.createMany({
        data: [
          { ...base, aiPostingMode: 'MANUAL', knownCost: '1' },
          {
            ...base,
            aiPostingMode: 'TEST',
            aiPostingPublicationKey: 'run:0',
            knownCost: '2',
          },
          { ...base, aiPostingMode: 'TEST', knownCost: '4' },
          {
            ...base,
            source: 'LOCAL_SYNCED',
            aiPostingMode: 'TEST',
            knownCost: '8',
          },
          {
            ...base,
            source: 'LOCAL_SYNCED',
            aiPostingChannelId: 'channel',
            knownCost: '16',
          },
        ],
      });
      await db.aiOperation.createMany({
        data: [
          { ...operation, operationId: `${tag}-1`, reservedCost: '0.25' },
          {
            ...operation,
            operationId: `${tag}-2`,
            reservedCost: '0.5',
            status: 'RUNNING',
            deadlineAt: new Date(0),
          },
          {
            ...operation,
            operationId: `${tag}-3`,
            reservedCost: '9',
            status: 'SUCCEEDED',
            pricingStatus: 'PRICED',
          },
        ],
      });
      const date = day.toISOString().slice(0, 10);
      const result = await dashboard({ from: date, to: date });
      const byMode = Object.fromEntries(
        (result.byPostingMode ?? []).map(({ mode, knownCost }) => [
          mode,
          Number(knownCost),
        ]),
      );
      expect(byMode).toMatchObject({ MANUAL: 3, TEST: 4, LOCAL: 24 });
      expect(result.unconfirmed).toEqual({
        requests: 2,
        reservedCost: '0.750000000000',
      });
      const held = async (status: 'SUCCEEDED' | 'UNKNOWN') =>
        (await dashboard({ from: date, to: date, status })).unconfirmed
          ?.requests;
      await expect(held('SUCCEEDED')).resolves.toBe(0);
      await expect(held('UNKNOWN')).resolves.toBe(2);
    } finally {
      await db.aiUsageDaily.deleteMany({ where: { model: tag } });
      await db.aiOperation.deleteMany({ where: { model: tag } });
    }
  });
});
