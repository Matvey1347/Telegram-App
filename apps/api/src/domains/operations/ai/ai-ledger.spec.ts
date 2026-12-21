import { batchBudgetKey, batchGroupBudgetKey } from './ai-autopilot-batch-budget';
/* In-memory transport/transaction mocks intentionally implement only exercised Prisma/fetch branches. */
/* eslint-disable @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-call, @typescript-eslint/require-await */
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import {
  AiAdmissionService,
  type AiExecutionRequest,
} from './ai-admission.service';
import { AiModelRegistry } from './ai-model-registry';
import { AiSettlementService } from './ai-settlement.service';
import { AiGateway } from './ai-gateway';
import { AiLocalConcurrency } from './ai-local-concurrency';

const decimal = (n: string) => new Prisma.Decimal(n);
function harness(usageSource: 'PRODUCTION' | 'LOCAL_UNSYNCED' = 'LOCAL_UNSYNCED') {
  const registry = new AiModelRegistry();
  const config = {
    ...registry.category('LEAD_AD_CLASSIFICATION'),
    enabled: true,
    dailyBudget: decimal('1'),
    monthlyBudget: decimal('1'),
    maxRequestCost: decimal('1'),
    version: 1,
  };
  const workspace = {
    enabled: true,
    automaticEnabled: false,
    aiPostingUnlimited: false,
    dailyBudget: decimal('0.0015'),
    monthlyBudget: decimal('1'),
    maxRequestCost: decimal('1'),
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
        operations.find(
          (o) => o.id === where.id && o.workspaceId === where.workspaceId,
        ),
      ),
      count: jest.fn(
        async ({ where }) =>
          operations.filter(
            (o) =>
              o.workspaceId === where.workspaceId &&
              (!where.category || where.category === o.category) &&
              o.status === where.status &&
              o.deadlineAt > where.deadlineAt.gt,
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
    telegramAiPostingAutopilotRun: { findFirst: jest.fn() },
    aiBudgetPeriod: {
      findUnique: jest.fn(async ({ where }) => buckets.get(JSON.stringify(where))),
      updateMany: jest.fn(async ({ where, data }) => {
        const row = buckets.get(JSON.stringify({ workspaceId_scope_period_periodStart: where }));
        if (row && data.periodEnd) row.periodEnd = data.periodEnd;
      }),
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
        if (data.periodEnd) row.periodEnd = data.periodEnd;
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

  function manualBatch() {
    const h = harness('PRODUCTION');
    h.tx.$queryRaw.mockResolvedValue([{ id: 'settings' }]);
    h.workspace.aiPostingUnlimited = true;
    h.workspace.automaticEnabled = true;
    Object.assign(h.config, h.registry.category('TELEGRAM_POSTING_TEXT'), {
      enabled: true, automaticEnabled: true, maxInputTokens: 4000, maxOutputTokens: 1000,
    });
    const runId = 'manual-batch-' + 'a'.repeat(40);
    const key = JSON.stringify({ workspaceId_scope_period_periodStart: batchBudgetKey('ws', runId) });
    const bucket = { id: key, spent: decimal('0'), reserved: decimal('0'), periodEnd: new Date(Date.now() + 100000) };
    const batchId = '01234567-89ab-4def-8123-456789abcdef';
    const group = { periodEnd: bucket.periodEnd };
    h.buckets.set(JSON.stringify({ workspaceId_scope_period_periodStart: batchGroupBudgetKey('ws', batchId) }), group);
    h.tx.telegramAiPostingAutopilotRun.findFirst.mockResolvedValue({ summary: { spendLimitCents: 70, batchId } });
    const request = () => ({
      ...h.request(), mode: 'AUTOMATIC' as const, category: 'TELEGRAM_POSTING_TEXT' as const,
      businessObjectId: 'channel', autopilotLeaseOwner: 'worker',
      aiPosting: { channelId: 'channel', autopilotRunId: runId, postingMode: 'AUTOMATIC' as const,
        dailyBudget: null, monthlyBudget: null },
    });
    return { h, request, bucket, key, group };
  }

  it('rejects a priced alias for capped dispatch', async () => {
    const { h, request, bucket, key } = manualBatch();
    h.config.modelId = 'gpt-6-luna';
    h.buckets.set(key, bucket);
    await expect(h.admission.admit(request())).rejects.toThrow('AI_BATCH_BUDGET_MODEL_UNSUPPORTED');
    expect(h.operations).toHaveLength(0);
  });

  it('closes the group for out-of-bound provider usage even when the reported charge fits', async () => {
    const { h, request, bucket, key, group } = manualBatch();
    h.buckets.set(key, bucket);
    const { operation } = await h.admission.admit(request());
    const settled = await h.settlement.settle(operation, {
      usage: {
        inputTokens: 10, outputTokens: 1001, cachedInputTokens: 0, cacheWriteTokens: 0,
        reasoningTokens: 0, totalTokens: 1011,
      },
      generationStarted: true, errorCategory: null, providerModel: operation.model, providerRequestId: 'test',
    });
    expect(settled.status).toBe('FAILED');
    expect(settled.errorCategory).toBe('AI_BATCH_BUDGET_PROVIDER_LIMIT_VIOLATION');
    expect(settled.actualCost?.lt(operation.reservedCost)).toBe(true);
    expect(group.periodEnd.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('requires a persisted allocation even on an unlimited workspace and refuses unbounded search', async () => {
    const { h, request, bucket, key } = manualBatch();
    await expect(h.admission.admit(request())).rejects.toThrow('AI_BATCH_BUDGET_UNAVAILABLE');
    h.buckets.set(key, bucket);
    await expect(h.admission.admit({
      ...request(), category: 'TELEGRAM_POSTING_REVIEW', postingImageSearch: {},
    })).rejects.toThrow('AI_BATCH_BUDGET_PROVIDER_UNBOUNDED');
    expect(h.operations).toHaveLength(0);
  });

  it('shares one run reservation under concurrent calls and holds it for unknown outcomes', async () => {
    const { h, request, bucket, key, group } = manualBatch();
    h.buckets.set(key, bucket);
    const [first, second] = await Promise.allSettled([h.admission.admit(request()), h.admission.admit(request())]);
    expect(first.status).toBe('fulfilled');
    expect(second).toMatchObject({ status: 'rejected', reason: expect.objectContaining({ message: 'AI_BUDGET_EXHAUSTED' }) });
    const [operation] = h.operations;
    expect(operation.reservedCost.toString()).toBe('0.3045');
    await expect(h.settlement.settle(operation, {
      generationStarted: true, usage: null, errorCategory: 'TIMEOUT',
      providerModel: null, providerRequestId: null,
    })).resolves.toMatchObject({ status: 'UNKNOWN', actualCost: null });
    await expect(h.admission.admit(request())).rejects.toThrow('AI_BUDGET_EXHAUSTED');
    expect(bucket.reserved.eq(operation.reservedCost)).toBe(true);
    await h.settlement.reconcile('admin', operation.id, { actualCost: '0.305', evidence: 'provider:receipt' });
    expect(bucket.spent.toString()).toBe('0.305');
    expect(bucket.reserved.isZero()).toBe(true);
    expect(+group.periodEnd).toBeLessThanOrEqual(Date.now());
    await expect(h.admission.admit(request())).rejects.toThrow('AI_BATCH_BUDGET_UNAVAILABLE');
  });

  it('reserves and settles the image search call fee together with model tokens', async () => {
    const h = harness();
    h.workspace.dailyBudget = decimal('1');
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

  it('removes monetary caps only for explicitly unlimited AI Posting while retaining accounting and other AI limits', async () => {
    const h = harness();
    h.workspace.aiPostingUnlimited = true;
    h.workspace.maxRequestCost = decimal('0.001');
    h.workspace.dailyBudget = decimal('0.001');
    h.workspace.monthlyBudget = decimal('0.001');
    Object.assign(h.config, h.registry.category('TELEGRAM_POSTING_IMAGE'), {
      enabled: true,
    });
    const req = {
      ...h.request(),
      category: 'TELEGRAM_POSTING_IMAGE' as const,
      businessObjectId: 'channel',
      aiPosting: {
        channelId: 'channel',
        postingMode: 'TEST' as const,
        dailyBudget: '0',
        monthlyBudget: '0',
      },
    };
    const result = await h.admission.admit(req);
    expect(result.operation.reservedCost.greaterThan(0)).toBe(true);
    expect(h.buckets.size).toBe(6);
    Object.assign(h.config, h.registry.category('LEAD_AD_CLASSIFICATION'), {
      enabled: true,
      modelId: 'gpt-5.4-mini-2026-03-17',
    });
    await expect(
      h.admission.admit({
        ...h.request(),
        operationId: h.request().operationId,
      }),
    ).rejects.toThrow('AI_REQUEST_BUDGET_EXCEEDED');
    h.workspace.aiPostingUnlimited = false;
    Object.assign(h.config, h.registry.category('TELEGRAM_POSTING_IMAGE'), {
      enabled: true,
    });
    await expect(
      h.admission.admit({ ...req, operationId: h.request().operationId }),
    ).rejects.toThrow('AI_REQUEST_BUDGET_EXCEEDED');
  });

  it('still requires automatic execution enablement for unlimited posting', async () => {
    const h = harness();
    h.workspace.aiPostingUnlimited = true;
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

  it('enforces the channel budget on paid Autopilot work even in an unlimited posting workspace', async () => {
    const h = harness();
    h.workspace.aiPostingUnlimited = true;
    h.workspace.automaticEnabled = true;
    Object.assign(h.config, h.registry.category('TELEGRAM_POSTING_TEXT'), {
      enabled: true, automaticEnabled: true,
    });
    await expect(h.admission.admit({
      ...h.request(),
      mode: 'AUTOMATIC',
      category: 'TELEGRAM_POSTING_TEXT',
      businessObjectId: 'channel',
      aiPosting: {
        channelId: 'channel', autopilotRunId: 'autopilot-run', postingMode: 'AUTOMATIC', monthlyBudget: '0',
      },
    })).rejects.toThrow('AI_BUDGET_EXHAUSTED');
  });

  it('allows an explicit image request limit above the workspace cap without changing text limits', async () => {
    const h = harness();
    h.workspace.maxRequestCost = decimal('0.05');
    h.workspace.dailyBudget = decimal('1');
    h.workspace.monthlyBudget = decimal('1');
    Object.assign(h.config, h.registry.category('TELEGRAM_POSTING_IMAGE'), {
      enabled: true,
      maxRequestCost: decimal('0.30'),
    });
    const image = {
      ...h.request(),
      category: 'TELEGRAM_POSTING_IMAGE' as const,
    };
    await expect(h.admission.admit(image)).resolves.toMatchObject({
      operation: { category: 'TELEGRAM_POSTING_IMAGE' },
    });
    h.config.maxRequestCost = decimal('0.20');
    await expect(
      h.admission.admit({ ...image, operationId: h.request().operationId }),
    ).rejects.toThrow('AI_REQUEST_BUDGET_EXCEEDED');
    h.config.maxRequestCost = null as never;
    await expect(
      h.admission.admit({ ...image, operationId: h.request().operationId }),
    ).rejects.toThrow('AI_REQUEST_BUDGET_EXCEEDED');
    Object.assign(h.config, h.registry.category('LEAD_AD_CLASSIFICATION'), {
      enabled: true,
      maxRequestCost: decimal('1'),
      modelId: 'gpt-5.4-mini-2026-03-17',
      maxInputTokens: 32768,
      maxOutputTokens: 8000,
    });
    await expect(h.admission.admit(h.request())).rejects.toThrow(
      'AI_REQUEST_BUDGET_EXCEEDED',
    );
  });
  it('reserves per-channel daily and monthly limits and tags operation dimensions', async () => {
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
    h.workspace.dailyBudget = decimal('1');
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
    h.workspace.dailyBudget = decimal('1');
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
    h.workspace.dailyBudget = decimal('1');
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
    h.workspace.dailyBudget = decimal('1');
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
  it('disables automatic calls unless both flags and category budgets are explicit', async () => {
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

describe('AI gateway authorization and failure idempotency', () => {
  it('enforces workspace and sales permissions before admission, with Support isolated', async () => {
    const h = harness(),
      provider: any = { execute: jest.fn() };
    const gateway = new AiGateway(
      h.auth,
      h.admission,
      new AiLocalConcurrency(),
      provider,
      h.settlement,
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
    h.workspace.dailyBudget = decimal('1');
    const admitted = await h.admission.admit(h.request());
    expect(admitted.replayed).toBe(false);
    expect(admitted.config.maxInputTokens).toBe(32768);
    expect(h.operations).toHaveLength(1);
  });
});
