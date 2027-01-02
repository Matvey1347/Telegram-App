/* In-memory transport/transaction mocks intentionally implement only exercised Prisma/fetch branches. */
/* eslint-disable @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-call, @typescript-eslint/require-await */
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import {
  AiAdmissionService,
  type AiExecutionRequest,
} from './ai-admission.service';
import { subscriptionAdmission } from './chatgpt-subscription.models';
import { AiModelRegistry } from './ai-model-registry';
import { AiSettlementService } from './ai-settlement.service';
import { AiGateway } from './ai-gateway';
import { AiLocalConcurrency } from './ai-local-concurrency';
import { AiProvider } from './ai-provider';
import { subscriptionAdmission } from './chatgpt-subscription.models';

const decimal = (n: string) => new Prisma.Decimal(n);
function harness(usageSource: 'PRODUCTION' | 'LOCAL_UNSYNCED' = 'LOCAL_UNSYNCED') {
  const registry = new AiModelRegistry();
  const config = {
    ...registry.category('LEAD_AD_CLASSIFICATION'),
    enabled: true,
    dailyBudget: decimal('0.000001'),
    monthlyBudget: decimal('0.000001'),
    maxRequestCost: decimal('0.000001'),
    version: 1,
  };
  const workspace = {
    enabled: true,
    automaticEnabled: false,
    aiPostingUnlimited: false,
    // Saved before the monthly limit became the only one: they must not limit anything.
    dailyBudget: decimal('0.000001') as Prisma.Decimal | null,
    monthlyBudget: decimal('0.0015') as Prisma.Decimal | null,
    maxRequestCost: decimal('0.000001') as Prisma.Decimal | null,
  };
  const operations: any[] = [],
    buckets = new Map<string, any>();
  const tx: any = {
    $executeRaw: jest.fn(),
    $queryRaw: jest.fn(async () => [
      {
        count: BigInt(
          operations.filter(
            (o) =>
              o.configurationSnapshot?.promptVersion === 'lead-media-vision-v1',
          ).length,
        ),
        committed: operations
          .filter(
            (o) =>
              o.configurationSnapshot?.promptVersion === 'lead-media-vision-v1',
          )
          .reduce(
            (sum, o) => sum.add(o.actualCost ?? o.reservedCost),
            decimal('0'),
          ),
      },
    ]),
    aiWorkspaceConfig: { findUnique: jest.fn(async () => workspace) },
    aiCategoryConfig: { findUnique: jest.fn(async () => config) },
    aiOperation: {
      findUnique: jest.fn(
        async ({ where }) =>
          operations.find(
            (o) =>
              o.workspaceId === where.workspaceId_operationId.workspaceId &&
              o.operationId === where.workspaceId_operationId.operationId,
          ) ?? null,
      ),
      findUniqueOrThrow: jest.fn(async ({ where }) =>
        operations.find((o) => o.id === where.id),
      ),
      findFirst: jest.fn(async ({ where }) =>
        operations.find((o) => where.reviewTextHash
          ? o.workspaceId === where.workspaceId && o.aiPostingChannelId === where.aiPostingChannelId &&
            o.reviewTextHash === where.reviewTextHash && o.createdAt >= where.createdAt.gte &&
            o.pricingStatus !== 'NOT_SENT' && o.reservedCost.gt(0)
          : o.id === where.id && o.workspaceId === where.workspaceId),
      ),
      count: jest.fn(
        async ({ where }) =>
          operations.filter(
            (o) =>
              o.workspaceId === where.workspaceId &&
              (!where.actorUserId || where.actorUserId === o.actorUserId) &&
              (!where.category || where.category === o.category) &&
              (!where.status || o.status === where.status) &&
              (!where.deadlineAt || o.deadlineAt > where.deadlineAt.gt) &&
              (!where.createdAt || o.createdAt > where.createdAt.gt),
          ).length,
      ),
      create: jest.fn(async ({ data }) => {
        const row = {
          id: randomUUID(),
          actualCost: null,
          providerModel: null,
          providerRequestId: null,
          finishedAt: null,
          durationMs: null,
          errorCategory: null,
          pricingEffectiveAt: null,
          inputTokens: null,
          outputTokens: null,
          cachedInputTokens: null,
          cacheWriteTokens: null,
          reasoningTokens: null,
          totalTokens: null,
          ...data,
        };
        operations.push(row);
        return row;
      }),
      update: jest.fn(async ({ where, data }) => {
        const row = operations.find((o) => o.id === where.id);
        Object.assign(row, data);
        return { ...row };
      }),
    },
    aiBudgetPeriod: {
      upsert: jest.fn(async ({ where, create }) => {
        const key = JSON.stringify(where);
        if (!buckets.has(key))
          buckets.set(key, {
            id: key,
            spent: decimal('0'),
            reserved: decimal('0'),
            ...create,
          });
        return buckets.get(key);
      }),
      update: jest.fn(async ({ where, data }) => {
        const row = where.id
          ? buckets.get(where.id)
          : buckets.get(JSON.stringify(where));
        if (data.reserved?.increment)
          row.reserved = row.reserved.add(data.reserved.increment);
        if (data.reserved?.decrement)
          row.reserved = row.reserved.sub(data.reserved.decrement);
        if (data.spent?.increment)
          row.spent = row.spent.add(data.spent.increment);
        return row;
      }),
    },
    aiUsageDaily: {
      upsert: jest.fn(async () => ({})),
      update: jest.fn(async () => ({})),
    },
  };
  let tail = Promise.resolve();
  const prisma: any = {
    $transaction: (fn: any) => {
      const pending = tail.then(() => fn(tx));
      tail = pending.catch(() => undefined);
      return pending;
    },
  };
  const auth: any = { require: jest.fn(async () => ({ workspaceId: 'ws' })) };
  const admission = new AiAdmissionService(prisma, registry, {
    enabled: true,
    configured: true,
    usageSource,
  } as any);
  const settlement = new AiSettlementService(prisma, auth, { usageSource } as never);
  const request = (): AiExecutionRequest => ({
    userId: 'user',
    workspaceId: 'ws',
    category: 'LEAD_AD_CLASSIFICATION',
    operationId: `${new Date().toISOString().slice(0, 10)}:${randomUUID()}`,
    mode: 'MANUAL',
    input: 'private content',
  });
  return {
    tx,
    registry,
    workspace,
    config,
    operations,
    buckets,
    prisma,
    auth,
    admission,
    settlement,
    request,
  };
}

describe('AI locked admission and settlement', () => {
  it('opens posting admission transactions in order and continues after a failure', async () => {
    const h = harness('PRODUCTION');
    const request = () => ({
      ...h.request(), category: 'TELEGRAM_POSTING_TEXT' as const,
      businessObjectId: 'channel',
      aiPosting: { channelId: 'channel', postingMode: 'TEST' as const },
    });
    let rejectFirst!: (error: Error) => void;
    const blocked = new Promise<never>((_, reject) => { rejectFirst = reject; });
    const transactions = jest.spyOn(h.prisma, '$transaction')
      .mockImplementationOnce(() => blocked);

    const first = expect(h.admission.admit(request())).rejects.toThrow('AI_ADMISSION_TIMEOUT');
    const second = h.admission.admit(request());
    await Promise.resolve();
    expect(transactions).toHaveBeenCalledTimes(1);

    rejectFirst(new Prisma.PrismaClientKnownRequestError('transaction expired', {
      code: 'P2028', clientVersion: 'fixture',
    }));
    await first;
    await expect(second).resolves.toMatchObject({ operation: { status: 'RUNNING' } });
    expect(h.operations).toHaveLength(1);
  });

  it('marks local AI operations as unsynced and production operations as production', async () => {
    const localHarness = harness('LOCAL_UNSYNCED');
    const local = await localHarness.admission.admit(localHarness.request());
    expect(local.operation.source).toBe('LOCAL_UNSYNCED');

    const productionHarness = harness('PRODUCTION');
    const production = await productionHarness.admission.admit(
      productionHarness.request(),
    );
    expect(production.operation.source).toBe('PRODUCTION');
  });

  it('runs simple text judgements on the cheap model and keeps authoring on the configured one', async () => {
    const h = harness();
    const review = { ...h.request(), category: 'TELEGRAM_POSTING_REVIEW' as const, businessObjectId: 'channel', postingReview: true,
      aiPosting: { channelId: 'channel', postingMode: 'TEST' as const } };
    Object.assign(h.config, { modelId: 'gpt-5.4-mini-2026-03-17' });
    Object.assign(h.workspace, { monthlyBudget: decimal('1') });
    expect((await h.admission.admit(review)).config.modelId).toBe('gpt-6-luna');
    const plan = { ...review, operationId: h.request().operationId, category: 'TELEGRAM_POSTING_PLAN' as const, postingReview: false };
    expect((await h.admission.admit(plan)).config.modelId).toBe('gpt-5.4-mini-2026-03-17');
    const classification = { ...plan, operationId: h.request().operationId, simple: true };
    expect((await h.admission.admit(classification)).config.modelId).toBe('gpt-6-luna');
  });

  it('reserves and settles the image search call fee together with model tokens', async () => {
    const h = harness();
    h.workspace.monthlyBudget = decimal('1');
    const request = {
      ...h.request(), category: 'TELEGRAM_POSTING_REVIEW' as const, businessObjectId: 'channel',
      aiPosting: { channelId: 'channel', postingMode: 'TEST' as const },
      postingImageSearch: { domain: 'pinterest.com' },
    };
    const { operation } = await h.admission.admit(request);
    expect(operation.reservedCost.gt('0.01')).toBe(true);
    const settled = await h.settlement.settle(operation, {
      providerModel: 'gpt-6-luna', providerRequestId: 'req_test',
      generationStarted: true, errorCategory: null, webSearchCalls: 1,
      usage: { inputTokens: 1000, outputTokens: 100, cachedInputTokens: 0, cacheWriteTokens: 0, totalTokens: 1100, reasoningTokens: 0 },
      result: { images: [] },
    });
    expect(settled.actualCost?.toString()).toBe('0.01015');
    expect(settled.pricingStatus).toBe('PRICED');
    // The per-call fee is traceable: the ledger keeps how many search calls were billed.
    expect(settled.webSearchCalls).toBe(1);
  });

  it('counts the searches of a client search in its API equivalent and reserves nothing', async () => {
    const h = harness();
    Object.assign(h.config, h.registry.category('AGENT_CLIENT_SEARCH'));
    const request = { ...h.request(), category: 'AGENT_CLIENT_SEARCH' as const };
    const { operation } = await h.admission.admit(request, true, subscriptionAdmission(request));
    expect(operation.reservedCost.toString()).toBe('0');
    const settle = (webSearchCalls: number) => h.settlement.settle(operation, {
      providerModel: 'gpt-6.1-terra', providerRequestId: null,
      generationStarted: true, errorCategory: null, webSearchCalls,
      usage: { inputTokens: 1000, outputTokens: 100, cachedInputTokens: 0, cacheWriteTokens: 0, totalTokens: 1100, reasoningTokens: 0 },
      result: { reply: '{}' },
    });
    // 1000 input at $1 and 100 output at $5 per million, and 20 searches at $0.01.
    expect((await settle(20)).actualCost?.toString()).toBe('0.2015');
  });

  const posting = (h: ReturnType<typeof harness>, category: 'TELEGRAM_POSTING_TEXT' | 'TELEGRAM_POSTING_IMAGE', autopilot = false) => {
    Object.assign(h.config, h.registry.category(category), {
      enabled: true, automaticEnabled: true,
      dailyBudget: decimal('0.000001'), monthlyBudget: decimal('0.000001'), maxRequestCost: decimal('0.000001'),
    });
    return {
      ...h.request(),
      mode: autopilot ? 'AUTOMATIC' as const : 'MANUAL' as const,
      category,
      businessObjectId: 'channel',
      aiPosting: {
        channelId: 'channel',
        ...(autopilot ? { autopilotRunId: 'autopilot-run' } : {}),
        postingMode: autopilot ? 'AUTOMATIC' as const : 'TEST' as const,
        dailyBudget: null,
        monthlyBudget: '0',
      },
    };
  };

  it('blocks another paid review of unchanged channel text for 24 hours', async () => {
    const h = harness();
    h.workspace.aiPostingUnlimited = true;
    h.workspace.monthlyBudget = null;
    Object.assign(h.config, h.registry.category('TELEGRAM_POSTING_REVIEW'), { enabled: true });
    const request = (text: string) => ({
      ...h.request(), category: 'TELEGRAM_POSTING_REVIEW' as const,
      businessObjectId: 'channel', postingReview: true, postingReviewText: text,
      aiPosting: { channelId: 'channel', postingMode: 'MANUAL' as const },
    });
    const first = await h.admission.admit(request('A draft'));
    first.operation.status = 'FAILED';
    await expect(h.admission.admit(request('A draft'))).rejects.toThrow('AI_POSTING_REVIEW_ALREADY_CHECKED');
    const changed = await h.admission.admit(request('A changed draft'));
    changed.operation.status = 'FAILED';
    first.operation.createdAt = new Date(Date.now() - 24 * 60 * 60 * 1000 - 1000);
    await expect(h.admission.admit(request('A draft'))).resolves.toBeDefined();
  });

  it.each([
    ['SUCCEEDED', 'PRICED', true],
    ['UNKNOWN', 'UNKNOWN', true],
    ['FAILED', 'NOT_SENT', false],
  ] as const)('handles repeat review after %s / %s', async (status, pricingStatus, blocked) => {
    const h = harness();
    h.workspace.monthlyBudget = null;
    h.workspace.aiPostingUnlimited = true;
    Object.assign(h.config, h.registry.category('TELEGRAM_POSTING_REVIEW'), { enabled: true });
    const request = () => ({ ...h.request(), category: 'TELEGRAM_POSTING_REVIEW' as const,
      businessObjectId: 'channel', postingReview: true, postingReviewText: 'same body',
      aiPosting: { channelId: 'channel', postingMode: 'MANUAL' as const } });
    const first = await h.admission.admit(request());
    const result = await h.settlement.settle(first.operation, {
      generationStarted: pricingStatus !== 'NOT_SENT',
      errorCategory: status === 'SUCCEEDED' ? null : 'PROVIDER_ERROR',
      providerModel: status === 'SUCCEEDED' ? first.operation.model : null,
      providerRequestId: null,
      usage: status === 'SUCCEEDED' ? { inputTokens: 10, outputTokens: 10, cachedInputTokens: 0, cacheWriteTokens: 0, totalTokens: 20, reasoningTokens: 0 } : null,
      result: status === 'SUCCEEDED' ? { reply: '{"approved":true}' } : undefined,
    });
    expect(result).toMatchObject({ status, pricingStatus });
    if (blocked) await expect(h.admission.admit(request())).rejects.toThrow('AI_POSTING_REVIEW_ALREADY_CHECKED');
    else await expect(h.admission.admit(request())).resolves.toBeDefined();
  });

  it('rejects a paid posting operation when the channel daily budget is exhausted even in an unlimited workspace', async () => {
    const h = harness();
    h.workspace.aiPostingUnlimited = true;
    h.workspace.monthlyBudget = null;
    await expect(h.admission.admit({ ...posting(h, 'TELEGRAM_POSTING_TEXT'), aiPosting: { channelId: 'channel', postingMode: 'TEST', dailyBudget: '0' } }))
      .rejects.toThrow('AI_POSTING_CHANNEL_DAILY_BUDGET_EXHAUSTED');
  });

  it.each([
    ['TELEGRAM_POSTING_TEXT', true], ['TELEGRAM_POSTING_IMAGE', true],
    ['TELEGRAM_POSTING_TEXT', false], ['TELEGRAM_POSTING_IMAGE', false],
  ] as const)('ignores hidden daily, per-request and category limits for %s (autopilot: %s)', async (category, autopilot) => {
    for (const unlimited of [true, false]) {
      const h = harness();
      h.workspace.automaticEnabled = true;
      h.workspace.aiPostingUnlimited = unlimited;
      h.workspace.monthlyBudget = decimal('100');
      const { operation } = await h.admission.admit(posting(h, category, autopilot));
      expect(operation.reservedCost.greaterThan('0.000001')).toBe(true);
      expect(h.buckets.size).toBe(6);
    }
  });

  it.each([true, false])('stops posting at the monthly limit even when it was marked unlimited (autopilot: %s)', async (autopilot) => {
    const h = harness();
    h.workspace.automaticEnabled = true;
    h.workspace.aiPostingUnlimited = true;
    h.workspace.monthlyBudget = decimal('100');
    await h.admission.admit(posting(h, 'TELEGRAM_POSTING_IMAGE', autopilot));
    const month = [...h.buckets.values()].find((b) => b.scope === 'WORKSPACE' && b.period === 'MONTH');
    month.spent = decimal('100');
    await expect(h.admission.admit(posting(h, 'TELEGRAM_POSTING_IMAGE', autopilot))).rejects.toThrow('AI_BUDGET_EXHAUSTED');
    h.workspace.monthlyBudget = decimal('200');
    await expect(h.admission.admit(posting(h, 'TELEGRAM_POSTING_IMAGE', autopilot))).resolves.toBeDefined();
  });

  it('without a monthly limit runs only the posting that was allowed to', async () => {
    const h = harness();
    h.workspace.monthlyBudget = null;
    await expect(h.admission.admit(h.request())).rejects.toThrow('AI_BUDGET_REQUIRED');
    await expect(h.admission.admit(posting(h, 'TELEGRAM_POSTING_TEXT'))).rejects.toThrow('AI_BUDGET_REQUIRED');
    h.workspace.aiPostingUnlimited = true;
    await expect(h.admission.admit(posting(h, 'TELEGRAM_POSTING_TEXT'))).resolves.toBeDefined();
  });

  it('still requires automatic execution enablement for unlimited posting', async () => {
    const h = harness();
    h.workspace.aiPostingUnlimited = true;
    h.workspace.monthlyBudget = decimal('1');
    Object.assign(h.config, h.registry.category('TELEGRAM_POSTING_TEXT'), {
      enabled: true,
      automaticEnabled: true,
    });
    const req = {
      ...h.request(),
      mode: 'AUTOMATIC' as const,
      category: 'TELEGRAM_POSTING_TEXT' as const,
      businessObjectId: 'channel',
      aiPosting: { channelId: 'channel', postingMode: 'AUTOMATIC' as const },
    };
    await expect(h.admission.admit(req)).rejects.toThrow(
      'AI_AUTOMATIC_DISABLED',
    );
    h.workspace.automaticEnabled = true;
    await expect(h.admission.admit(req)).resolves.toMatchObject({
      operation: { category: 'TELEGRAM_POSTING_TEXT' },
    });
  });

  it('records per-channel daily and monthly spend and tags operation dimensions', async () => {
    const h = harness();
    const request: AiExecutionRequest = {
      ...h.request(),
      businessObjectId: 'channel-1',
      aiPosting: {
        channelId: 'channel-1',
        testRunId: 'test-run-1',
        publicationIndex: 2,
        attempt: 2,
        postingMode: 'TEST',
        dailyBudget: '1',
        monthlyBudget: '10',
      },
    };
    const admitted = await h.admission.admit(request);
    expect(admitted.operation).toMatchObject({
      aiPostingChannelId: 'channel-1',
      aiPostingTestRunId: 'test-run-1',
      aiPostingPublicationIndex: 2,
      aiPostingAttempt: 2,
      aiPostingMode: 'TEST',
    });
    expect(
      [...h.buckets.values()].filter((bucket) =>
        bucket.scope.startsWith('TELEGRAM_CHANNEL:channel-1'),
      ),
    ).toHaveLength(2);
  });
  it('admits an image-based posting review only with posting context', async () => {
    const h = harness();
    h.workspace.monthlyBudget = decimal('1');
    Object.assign(h.config, h.registry.category('TELEGRAM_POSTING_REVIEW'), {
      enabled: true,
      maxRequestCost: decimal('1'),
    });
    const request: AiExecutionRequest = {
      ...h.request(),
      category: 'TELEGRAM_POSTING_REVIEW',
      businessObjectId: 'channel-1',
      image: { mime: 'image/jpeg', data: Buffer.from([255, 216, 255, 1]) },
    };
    await expect(h.admission.admit(request)).rejects.toThrow('AI_REQUEST_INVALID');
    await expect(h.admission.admit({
      ...request,
      aiPosting: { channelId: 'channel-1', postingMode: 'TEST' },
    })).resolves.toMatchObject({
      operation: {
        category: 'TELEGRAM_POSTING_REVIEW',
        configurationSnapshot: { schemaId: 'telegram_posting_visual_review_v1' },
      },
    });
  });
  it('blocks a 31st media operation even when budget remains', async () => {
    const h = harness();
    h.tx.$queryRaw.mockResolvedValue([
      { count: BigInt(30), committed: decimal('0.10') },
    ]);
    await expect(
      h.admission.admit({
        ...h.request(),
        businessObjectId: 'item',
        durableVersion: 'lead-media-vision-v1',
        mediaPilotSourceId: 'source',
        image: { mime: 'image/jpeg', data: Buffer.from([255, 216, 255, 1]) },
      }),
    ).rejects.toThrow('AI_MEDIA_PILOT_BUDGET_EXHAUSTED');
    expect(h.operations).toHaveLength(0);
  });
  it('reserves once for a vision payload and rejects changed image bytes on replay', async () => {
    const h = harness();
    const request: AiExecutionRequest = {
      ...h.request(),
      businessObjectId: 'observation',
      durableVersion: 'lead-media-vision-v1',
      mediaPilotSourceId: 'source',
      image: { mime: 'image/jpeg', data: Buffer.from([255, 216, 255, 10, 11]) },
    };
    const first = await h.admission.admit(request);
    const repeated = await h.admission.admit(request);
    expect([first.replayed, repeated.replayed]).toEqual([false, true]);
    expect(h.operations).toHaveLength(1);
    expect(JSON.stringify(h.operations)).not.toContain('255,216,255,10,11');
    await expect(
      h.admission.admit({
        ...request,
        image: { mime: 'image/jpeg', data: Buffer.from([255, 216, 255, 12]) },
      }),
    ).rejects.toThrow('AI_OPERATION_CONFLICT');
  });
  it('serializes duplicate IDs and rejects changed payload without persisting content', async () => {
    const h = harness(),
      request = h.request();
    const admitted = await Promise.all([
      h.admission.admit(request),
      h.admission.admit(request),
    ]);
    expect(admitted.map((x) => x.replayed)).toEqual([false, true]);
    expect(h.operations).toHaveLength(1);
    expect(JSON.stringify(h.operations)).not.toContain('private content');
    expect(h.buckets.size).toBe(4);
    await expect(
      h.admission.admit({ ...request, input: 'different' }),
    ).rejects.toThrow('AI_OPERATION_CONFLICT');
  });
  it('concurrent distinct admissions cannot spend the same budget', async () => {
    const h = harness();
    const results = await Promise.allSettled([
      h.admission.admit(h.request()),
      h.admission.admit(h.request()),
    ]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
    expect(h.operations).toHaveLength(1);
  });
  it('bounds live category requests and ignores expired leases for concurrency', async () => {
    const h = harness();
    h.workspace.monthlyBudget = decimal('1');
    const admitted = await h.admission.admit(h.request());
    await h.admission.admit(h.request());
    await expect(h.admission.admit(h.request())).rejects.toThrow(
      'AI_CAPACITY_EXHAUSTED',
    );
    admitted.operation.deadlineAt = new Date(Date.now() - 1);
    await h.admission.admit(h.request());
    expect(h.operations).toHaveLength(3);
  });

  it('admits new posting immediately with 32 uncertain operations and retains their reserves', async () => {
    const h = harness();
    h.workspace.monthlyBudget = decimal('1');
    const request = (): AiExecutionRequest => ({
      ...h.request(),
      category: 'TELEGRAM_POSTING_PLAN',
      businessObjectId: 'channel',
      aiPosting: { channelId: 'channel', postingMode: 'TEST' },
    });
    const { operation } = await h.admission.admit(request());
    operation.status = 'UNKNOWN';
    for (let index = 1; index < 32; index++) {
      h.operations.push({
        ...operation,
        id: randomUUID(),
        operationId: randomUUID(),
      });
    }

    const accountingBefore = [...h.buckets.values()].map((bucket) => bucket.reserved);
    const { operation: next } = await h.admission.admit(request());
    expect(h.operations.filter(({ status }) => status === 'UNKNOWN')).toHaveLength(32);
    expect([...h.buckets.values()].map((bucket, index) =>
      bucket.reserved.eq(accountingBefore[index].add(next.reservedCost)),
    )).toEqual(Array(accountingBefore.length).fill(true));
  });

  it('holds actual usage with unsupported cache writes and only reconciles expired RUNNING', async () => {
    const h = harness();
    h.workspace.monthlyBudget = decimal('1');
    h.config.modelId = 'gpt-5.4-mini-2026-03-17';
    const admitted = await h.admission.admit(h.request());
    await expect(
      h.settlement.reconcile('admin', admitted.operation.id, {
        actualCost: '0',
        evidence: 'audit:early',
      }),
    ).rejects.toThrow('AI_RECONCILIATION_NOT_ALLOWED');
    const settled = await h.settlement.settle(admitted.operation, {
      generationStarted: true,
      usage: {
        inputTokens: 10,
        outputTokens: 1,
        cachedInputTokens: 0,
        cacheWriteTokens: 1,
        reasoningTokens: 0,
        totalTokens: 11,
      },
      errorCategory: null,
      providerModel: 'gpt-5.4-mini-2026-03-17',
      providerRequestId: 'req_safe',
    });
    expect(settled).toMatchObject({
      status: 'UNKNOWN',
      pricingStatus: 'UNPRICED',
      actualCost: null,
      cacheWriteTokens: 1,
    });
    expect(
      [...h.buckets.values()].every((b) =>
        b.reserved.eq(admitted.operation.reservedCost),
      ),
    ).toBe(true);
  });
  it('does not freshly execute old, future or deleted operation keys', async () => {
    const h = harness();
    for (const date of ['2020-01-01', '2099-01-01'])
      await expect(
        h.admission.admit({
          ...h.request(),
          operationId: `${date}:${randomUUID()}`,
        }),
      ).rejects.toThrow('AI_OPERATION_DATE_INVALID');
    expect(h.operations).toHaveLength(0);
  });
  it('disables automatic calls unless both flags are explicit', async () => {
    const h = harness();
    await expect(
      h.admission.admit({ ...h.request(), mode: 'AUTOMATIC' }),
    ).rejects.toThrow('AI_AUTOMATIC_DISABLED');
    h.workspace.enabled = false;
    await expect(h.admission.admit(h.request())).rejects.toThrow('AI_DISABLED');
  });
  it('requeues a locally reconciled synced receipt and takes the snapshot gate before its workspace lock', async () => {
    const h = harness();
    const admitted = await h.admission.admit(h.request());
    const unknown = await h.settlement.settle(admitted.operation, {
      generationStarted: true, usage: null, errorCategory: 'TIMEOUT', providerModel: null, providerRequestId: null,
    });
    h.operations[0].source = 'LOCAL_SYNCED';
    h.tx.$executeRaw.mockClear();
    const updated = await h.settlement.reconcile('admin', unknown.id, { actualCost: '0.002', evidence: 'provider:receipt' });
    expect(updated.source).toBe('LOCAL_UNSYNCED');
    expect(h.tx.$executeRaw.mock.calls[0][0].sql).toContain('local-ai-snapshot');
    expect(h.tx.$executeRaw.mock.calls[1][0].values).toContain('internal-ai:ws');
  });
  it('holds missing usage, manually reconciles four periods once and retracts UNKNOWN rollup', async () => {
    const h = harness(),
      admitted = await h.admission.admit(h.request());
    const unknown = await h.settlement.settle(admitted.operation, {
      generationStarted: true,
      usage: null,
      errorCategory: 'TIMEOUT',
      providerModel: null,
      providerRequestId: null,
    });
    expect(unknown).toMatchObject({ status: 'UNKNOWN', actualCost: null });
    expect([...h.buckets.values()].every((b) => b.reserved.eq('0.0015'))).toBe(
      true,
    );
    const reconciled = await h.settlement.reconcile('admin', unknown.id, {
      actualCost: '0.002',
      evidence: 'invoice:verified_123',
    });
    expect(reconciled).toMatchObject({
      status: 'RECONCILED',
      pricingStatus: 'MANUAL',
      inputTokens: null,
    });
    expect(
      [...h.buckets.values()].every(
        (b) => b.reserved.eq(0) && b.spent.eq('0.002'),
      ),
    ).toBe(true);
    expect(h.tx.aiUsageDaily.upsert).toHaveBeenCalledTimes(2);
    expect(h.tx.aiUsageDaily.update).toHaveBeenCalledTimes(1);
    await expect(
      h.settlement.reconcile('admin', unknown.id, {
        actualCost: '0',
        evidence: 'audit:twice',
      }),
    ).rejects.toThrow('AI_RECONCILIATION_NOT_ALLOWED');
    await expect(h.admission.admit(h.request())).rejects.toThrow(
      'AI_BUDGET_EXHAUSTED',
    );
  });
  it('releases only known-before-generation failures without fake zero cost', async () => {
    const h = harness(),
      admitted = await h.admission.admit(h.request());
    expect(
      await h.settlement.settle(admitted.operation, {
        generationStarted: false,
        usage: null,
        errorCategory: 'INPUT_TOKEN_LIMIT',
        providerModel: null,
        providerRequestId: null,
      }),
    ).toMatchObject({
      status: 'FAILED',
      pricingStatus: 'NOT_SENT',
      actualCost: null,
    });
    expect(
      [...h.buckets.values()].every((b) => b.reserved.eq(0) && b.spent.eq(0)),
    ).toBe(true);
  });
  it('prices failed structured output with usage and records cost overruns', async () => {
    const h = harness(),
      admitted = await h.admission.admit(h.request());
    const settled = await h.settlement.settle(admitted.operation, {
      generationStarted: true,
      usage: {
        inputTokens: 32000,
        outputTokens: 8000,
        cachedInputTokens: 0,
        cacheWriteTokens: 0,
        reasoningTokens: 0,
        totalTokens: 40000,
      },
      errorCategory: 'OUTPUT_SCHEMA_INVALID',
      providerModel: 'gpt-6-luna',
      providerRequestId: 'req_x',
    });
    expect(settled.status).toBe('FAILED');
    expect(settled.actualCost?.gt(settled.reservedCost)).toBe(true);
    expect(
      [...h.buckets.values()].every(
        (b) => b.spent.eq('0.0072') && b.reserved.eq(0),
      ),
    ).toBe(true);
  });
  it('rejects nonreference reconciliation evidence and another workspace', async () => {
    const h = harness();
    await expect(
      h.settlement.reconcile('admin', 'missing', {
        actualCost: '0',
        evidence: 'customer text',
      }),
    ).rejects.toThrow('AI_RECONCILIATION_INVALID');
    await expect(
      h.settlement.reconcile('admin', 'missing', {
        actualCost: '0',
        evidence: 'audit:valid',
      }),
    ).rejects.toThrow('AI_OPERATION_NOT_FOUND');
  });
});

describe('ChatGPT subscription in the ledger', () => {
  const admit = async (category: 'TELEGRAM_POSTING_TEXT' | 'TELEGRAM_POSTING_IMAGE') => {
    const h = harness();
    Object.assign(h.config, h.registry.category(category), { enabled: true, dailyBudget: decimal('0'), monthlyBudget: decimal('0') });
    const request: AiExecutionRequest = {
      ...h.request(), category, businessObjectId: 'channel',
      aiPosting: { channelId: 'channel', postingMode: 'MANUAL', dailyBudget: '0' },
    };
    const { operation, config } = await h.admission.admit(request, true, subscriptionAdmission(request));
    return { h, operation, config };
  };
  const outcome = (providerModel: string) => ({
    generationStarted: true, errorCategory: null, providerModel, providerRequestId: null, result: {},
    usage: { inputTokens: 1000, cachedInputTokens: 200, cacheWriteTokens: 0, outputTokens: 100, reasoningTokens: 0, totalTokens: 1100 },
  });
  it('prices the run by API tariffs without touching money budgets', async () => {
    const { h, operation, config } = await admit('TELEGRAM_POSTING_TEXT');
    expect(operation).toMatchObject({ provider: 'chatgpt', model: 'gpt-6.1-terra' });
    expect(operation.reservedCost.eq(0)).toBe(true);
    expect(config.modelId).toBe('gpt-6.1-terra');
    const settled = await h.settlement.settle(operation, outcome('gpt-6.1-terra'));
    // 800 fresh x $1, 200 cached x $0.05 and 100 output x $5 per million.
    expect(settled).toMatchObject({ status: 'SUCCEEDED', pricingStatus: 'PRICED' });
    expect(settled.actualCost!.toFixed(5)).toBe('0.00131');
    expect(h.buckets.size).toBe(0);
  });
  it('adds the estimated picture price only to a delivered picture', async () => {
    const drawn = await admit('TELEGRAM_POSTING_IMAGE');
    const settled = await drawn.h.settlement.settle(drawn.operation, outcome('gpt-image-2'));
    expect(settled.actualCost!.toFixed(6)).toBe('0.015132');
    const failed = await admit('TELEGRAM_POSTING_IMAGE');
    const missing = await failed.h.settlement.settle(failed.operation, { ...outcome('gpt-image-2'), errorCategory: 'SUBSCRIPTION_OUTPUT_INVALID' });
    expect(missing).toMatchObject({ status: 'FAILED', pricingStatus: 'PRICED' });
    expect(missing.actualCost!.toFixed(6)).toBe('0.000132');
  });
  it('closes a timed-out run instead of leaving money unconfirmed', async () => {
    const { h, operation } = await admit('TELEGRAM_POSTING_TEXT');
    await expect(h.settlement.settle(operation, { ...outcome('gpt-6.1-terra'), usage: null, errorCategory: 'TIMEOUT' }))
      .resolves.toMatchObject({ status: 'FAILED', pricingStatus: 'UNPRICED', actualCost: null });
  });
});

describe('a repeat of a request that continued on the API', () => {
  const setup = (category: 'TELEGRAM_POSTING_TEXT' | 'TELEGRAM_POSTING_IMAGE', result: unknown, storageFailures = 0) => {
    const h = harness();
    Object.assign(h.config, h.registry.category(category), { enabled: true, dailyBudget: decimal('1'), monthlyBudget: decimal('1') });
    h.workspace.monthlyBudget = decimal('1');
    const results = new Map<string, any>();
    h.prisma.aiOperationResult = {
      createMany: jest.fn(async ({ data: [row] }: any) => {
        if (storageFailures-- > 0) throw new Error('storage');
        results.set(row.operationDbId, row);
      }),
      findUnique: async ({ where }: any) => results.get(where.operationDbId) ?? null,
    };
    h.prisma.aiOperation = { findFirst: async ({ where }: any) => h.operations.find((o) => where.operationId.in.includes(o.operationId)) ?? null };
    const provider = {
      execute: jest.fn(async (_input: string, config: { modelId: string }) => ({
        generationStarted: true, errorCategory: null, providerModel: config.modelId, providerRequestId: null, result,
        usage: { inputTokens: 100, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 10, reasoningTokens: 0, totalTokens: 110 },
      })),
    };
    const route = { connectionId: 'connection', account: 'account', fallbackToApi: true };
    const subscription = {
      route: jest.fn(async (): Promise<typeof route | null> => route),
      withTurn: (_route: unknown, _request: unknown, work: (turn: unknown) => unknown) => work({ ready: false, reason: 'SUBSCRIPTION_LIMIT' }),
      execute: jest.fn(async () => ({ usage: null, generationStarted: false, errorCategory: 'SUBSCRIPTION_LIMIT', providerModel: null, providerRequestId: null })),
    };
    const gateway = new AiGateway(
      h.auth, h.admission, new AiLocalConcurrency(), provider as never, h.settlement,
      { resolve: () => Promise.resolve({ key: 'server', connection: null }) } as never, subscription as never,
    );
    const request: AiExecutionRequest = {
      ...h.request(), category, businessObjectId: 'channel',
      aiPosting: { channelId: 'channel', postingMode: 'MANUAL' },
    };
    return { h, provider, route, subscription, gateway, request };
  };
  it.each([
    ['text', 'TELEGRAM_POSTING_TEXT', { reply: 'paid text' }],
    ['a picture', 'TELEGRAM_POSTING_IMAGE', { imageBase64: 'A'.repeat(200_000), contentType: 'image/jpeg' }],
  ] as const)('returns the paid answer with %s without paying again', async (_name, category, result) => {
    const { gateway, request, provider, subscription } = setup(category, result);
    const first = await gateway.execute(request);
    expect(first).toMatchObject({ result, replayed: false, operation: { status: 'SUCCEEDED', provider: 'openai' } });
    // The process died before the caller used the answer; the same request comes again.
    const repeat = await gateway.execute(request);
    expect(repeat).toMatchObject({ result, replayed: true, operation: { operationId: first.operation.operationId } });
    expect(provider.execute).toHaveBeenCalledTimes(1);
    expect(subscription.execute).toHaveBeenCalledTimes(1);
  });
  it.each([
    ['the subscription was turned off', null],
    ['the API was forbidden after a failure', { connectionId: 'connection', account: 'account', fallbackToApi: false }],
  ])('returns it when %s before the repeat', async (_name, route) => {
    const { gateway, request, provider, subscription } = setup('TELEGRAM_POSTING_TEXT', { reply: 'paid text' });
    const first = await gateway.execute(request);
    subscription.route.mockResolvedValue(route);
    await expect(gateway.execute(request)).resolves.toMatchObject({
      result: { reply: 'paid text' }, replayed: true, operation: { operationId: first.operation.operationId, status: 'SUCCEEDED' },
    });
    expect(provider.execute).toHaveBeenCalledTimes(1);
  });
  it('starts nothing new when the subscription was turned off and the API never finished the request', async () => {
    const { gateway, request, provider, route, subscription } = setup('TELEGRAM_POSTING_TEXT', {});
    subscription.route.mockResolvedValueOnce({ ...route, fallbackToApi: false }).mockResolvedValue(null);
    await gateway.execute(request);
    await expect(gateway.execute(request)).resolves.toMatchObject({ replayed: true, operation: { provider: 'chatgpt', status: 'FAILED' } });
    expect(provider.execute).not.toHaveBeenCalled();
  });
  it('finds it after midnight with the subscription turned off', async () => {
    jest.useFakeTimers({ now: new Date('2026-01-01T23:59:50Z'), doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
    try {
      const { gateway, request, provider, subscription } = setup('TELEGRAM_POSTING_TEXT', { reply: 'paid text' });
      const withTurn = subscription.withTurn;
      // The wait for the turn crosses midnight, so both operations carry the next day.
      subscription.withTurn = (...args) => {
        jest.setSystemTime(new Date('2026-01-02T00:05:00Z'));
        return withTurn(...args);
      };
      await gateway.execute(request);
      subscription.route.mockResolvedValue(null);
      await expect(gateway.execute(request)).resolves.toMatchObject({ result: { reply: 'paid text' }, replayed: true });
      expect(provider.execute).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });
  it('stores the answer on the second try', async () => {
    const { gateway, request } = setup('TELEGRAM_POSTING_TEXT', { reply: 'paid text' }, 1);
    await gateway.execute(request);
    await expect(gateway.execute(request)).resolves.toMatchObject({ result: { reply: 'paid text' }, replayed: true });
  });
  it('says the answer is gone instead of an empty success when it could not be stored', async () => {
    const { gateway, request, provider } = setup('TELEGRAM_POSTING_TEXT', { reply: 'paid text' }, 2);
    await expect(gateway.execute(request)).resolves.toMatchObject({ result: { reply: 'paid text' }, operation: { status: 'SUCCEEDED' } });
    await expect(gateway.execute(request)).rejects.toThrow('AI_RESULT_UNAVAILABLE');
    expect(provider.execute).toHaveBeenCalledTimes(1);
  });
  it('stores text that Postgres would refuse', async () => {
    const { gateway, request, h } = setup('TELEGRAM_POSTING_TEXT', { reply: 'a\u0000b\ud83d' });
    await gateway.execute(request);
    expect(h.prisma.aiOperationResult.createMany.mock.calls[0][0].data[0].output).toEqual({ reply: 'ab' });
  });
});

describe('a run stopped while the API counts tokens', () => {
  it('never sends the paid request', async () => {
    const h = harness();
    Object.assign(h.config, h.registry.category('TELEGRAM_POSTING_TEXT'), { enabled: true, dailyBudget: decimal('1'), monthlyBudget: decimal('1') });
    h.workspace.monthlyBudget = decimal('1');
    const stopped = new Error('stopped');
    let active = true;
    const fetched = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      active = false;
      return new Response(JSON.stringify({ input_tokens: 10 }), { status: 200 });
    });
    try {
      const gateway = new AiGateway(
        h.auth, h.admission, new AiLocalConcurrency(), new AiProvider({ key: () => 'test' }, h.registry), h.settlement,
        { resolve: () => Promise.resolve({ key: 'server', connection: null }) } as never,
      );
      const request: AiExecutionRequest = {
        ...h.request(), category: 'TELEGRAM_POSTING_TEXT', businessObjectId: 'channel',
        aiPosting: { channelId: 'channel', postingMode: 'MANUAL' },
      };
      await expect(gateway.execute(request, () => (active ? Promise.resolve() : Promise.reject(stopped)))).rejects.toBe(stopped);
      expect(fetched.mock.calls.map(([url]) => url)).toEqual(['https://api.openai.com/v1/responses/input_tokens']);
      expect(h.operations).toEqual([expect.objectContaining({ status: 'FAILED', pricingStatus: 'NOT_SENT' })]);
      expect([...h.buckets.values()].every((bucket) => bucket.reserved.eq(0) && bucket.spent.eq(0))).toBe(true);
    } finally {
      fetched.mockRestore();
    }
  });
});

describe('AI gateway authorization and failure idempotency', () => {
  it('repeats once under a new id when midnight passes between the date check and admission', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-23T23:59:59Z'), doNotFake: ['nextTick', 'setImmediate'] });
    try {
      const h = harness();
      h.workspace.monthlyBudget = decimal('1');
      h.prisma.aiOperation = { findFirst: async () => null };
      const provider = { execute: jest.fn(async () => ({
        generationStarted: true, errorCategory: null, providerModel: h.config.modelId, providerRequestId: null, result: { reply: 'ok' },
        usage: { inputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 1, reasoningTokens: 0, totalTokens: 2 },
      })) };
      const gateway = new AiGateway(h.auth, h.admission, new AiLocalConcurrency(), provider as never, h.settlement, {
        resolve: async () => {
          jest.setSystemTime(new Date('2026-12-24T00:00:01Z'));
          return { key: 'server', connection: null };
        },
      } as never);
      const request = h.request();
      const outcome = await gateway.execute(request);
      expect(outcome.operation.operationId).toBe(`2026-12-24${request.operationId.slice(10)}`);
      expect(h.operations).toHaveLength(1);
      expect(provider.execute).toHaveBeenCalledTimes(1);
      // An id the caller kept from yesterday is still refused.
      await expect(gateway.execute({ ...h.request(), operationId: request.operationId }))
        .rejects.toThrow('AI_OPERATION_DATE_INVALID');
    } finally {
      jest.useRealTimers();
    }
  });
  it('enforces workspace and sales permissions before admission, with Support isolated', async () => {
    const h = harness(),
      provider: any = { execute: jest.fn() };
    const gateway = new AiGateway(
      h.auth,
      h.admission,
      new AiLocalConcurrency(),
      provider,
      h.settlement,
      { resolve: () => Promise.resolve({ key: 'server', connection: null }) } as never,
    );
    await expect(
      gateway.execute({ ...h.request(), workspaceId: 'other' }),
    ).rejects.toThrow('AI_WORKSPACE_MISMATCH');
    h.auth.require.mockImplementation(async (_u, permission) => {
      if (permission === 'adSales.crm.view') throw new Error('denied');
      return { workspaceId: 'ws' };
    });
    await expect(gateway.execute(h.request())).rejects.toThrow('denied');
    expect(provider.execute).not.toHaveBeenCalled();
    provider.execute.mockResolvedValue({
      generationStarted: false,
      usage: null,
      errorCategory: 'INPUT_TOKEN_LIMIT',
      providerModel: null,
      providerRequestId: null,
    });
    h.auth.require.mockClear();
    await gateway.execute({ ...h.request(), category: 'SUPPORT_ASSISTANT' });
    expect(
      h.auth.require.mock.calls.map(([, permission]) => permission),
    ).toEqual(['operations.executeAi']);
  });
  it('releases the reservation without dispatch when stock-only is enabled during admission', async () => {
    const h = harness();
    h.workspace.automaticEnabled = true;
    h.workspace.monthlyBudget = decimal('1');
    Object.assign(h.config, h.registry.category('TELEGRAM_POSTING_TEXT'), {
      enabled: true, automaticEnabled: true,
      dailyBudget: decimal('1'), monthlyBudget: decimal('1'),
    });
    const provider = { execute: jest.fn() };
    const pool = new AiLocalConcurrency();
    const gateway = new AiGateway(h.auth, h.admission, pool, provider as never, h.settlement, { resolve: () => Promise.resolve({ key: 'server', connection: null }) } as never);
    let admitted!: () => void;
    let resume!: () => void;
    const admissionPaused = new Promise<void>((resolve) => { admitted = resolve; });
    const resumeAdmission = new Promise<void>((resolve) => { resume = resolve; });
    const admit = h.admission.admit.bind(h.admission);
    jest.spyOn(h.admission, 'admit').mockImplementation(async (request) => {
      const result = await admit(request);
      admitted();
      await resumeAdmission;
      return result;
    });
    let stockOnly = false;
    const paused = new Error('stock-only enabled');
    const beforeDispatch = jest.fn(async () => {
      if (stockOnly) throw paused;
    });
    const request: AiExecutionRequest = {
      ...h.request(),
      category: 'TELEGRAM_POSTING_TEXT',
      mode: 'AUTOMATIC',
      businessObjectId: 'channel',
      aiPosting: { channelId: 'channel', autopilotRunId: 'autopilot-run', postingMode: 'AUTOMATIC' },
    };
    const execution = expect(gateway.execute(request, beforeDispatch)).rejects.toBe(paused);
    await admissionPaused;
    const reservedDuringAdmission = [...h.buckets.values()].map((bucket) => bucket.reserved);
    stockOnly = true;
    resume();
    await execution;

    expect(reservedDuringAdmission.length).toBeGreaterThan(0);
    expect(reservedDuringAdmission.every((reserved) => reserved.gt(0))).toBe(true);
    expect(provider.execute).not.toHaveBeenCalled();
    expect(h.operations).toEqual([expect.objectContaining({
      status: 'FAILED', pricingStatus: 'NOT_SENT', errorCategory: 'PROVIDER_NOT_DISPATCHED',
    })]);
    expect([...h.buckets.values()].every((bucket) => bucket.reserved.eq(0) && bucket.spent.eq(0))).toBe(true);
    await expect(gateway.execute(request, beforeDispatch)).resolves.toMatchObject({ replayed: true });
    expect(beforeDispatch).toHaveBeenCalledTimes(1);
    expect(provider.execute).not.toHaveBeenCalled();
  });

  it('never repeats provider work after settlement DB failure and returns metadata-only replay', async () => {
    const h = harness(),
      provider: any = {
        execute: jest.fn(async () => ({
          generationStarted: true,
          usage: null,
          errorCategory: 'TIMEOUT',
          providerModel: null,
          providerRequestId: null,
        })),
      };
    const settlement: any = {
      settle: jest.fn(async () => {
        throw new Error('db failure secret');
      }),
    };
    const gateway = new AiGateway(
        h.auth,
        h.admission,
        new AiLocalConcurrency(),
        provider,
        settlement,
        { resolve: () => Promise.resolve({ key: 'server', connection: null }) } as never,
      ),
      request = h.request();
    await expect(gateway.execute(request)).rejects.toThrow(
      'AI_SETTLEMENT_UNCERTAIN',
    );
    expect(await gateway.execute(request)).toMatchObject({
      replayed: true,
      operation: { status: 'RUNNING' },
    });
    expect(provider.execute).toHaveBeenCalledTimes(1);
    expect([...h.buckets.values()].every((b) => b.reserved.eq('0.0015'))).toBe(
      true,
    );
  });
});

describe('configured input ceiling integration', () => {
  it('accepts the exact32768 configuration ceiling rather than a divergent32000 guard', async () => {
    const h = harness();
    h.config.maxInputTokens = 32768;
    h.workspace.monthlyBudget = decimal('1');
    const admitted = await h.admission.admit(h.request());
    expect(admitted.replayed).toBe(false);
    expect(admitted.config.maxInputTokens).toBe(32768);
    expect(h.operations).toHaveLength(1);
  });
});
