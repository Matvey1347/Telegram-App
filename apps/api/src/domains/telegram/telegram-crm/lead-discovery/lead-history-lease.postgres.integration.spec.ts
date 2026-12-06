import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { assertLeadHistoryLease } from './lead-history-lease';
import { leadHistoryBindingKey } from './lead-history-binding';
import { HISTORY_RUNNING } from './lead-history-status';
import { TelegramLeadIngestService } from './lead-ingest.service';
import {
  commitLeadHistoryPage,
  type LeadHistoryPageCommit,
} from './lead-history-page';
import { TelegramLeadHistoryWorker } from './lead-history-worker.service';
import { TelegramLeadHistoryJobService } from './lead-history-job.service';
import type { TelegramCrmRuntimeManager } from '../telegram-crm-runtime-manager.service';
import type { TelegramLeadTransportEvents } from '../../../../telegram/shared/mtproto/telegram-lead-transport-events';
import type { TelegramLeadAnalysisExecutor } from './lead-analysis-executor.service';
import type { ModuleRef } from '@nestjs/core';
import type { ConfigService } from '@nestjs/config';
import { Subject } from 'rxjs';
import { leadTransportSnapshot } from './lead-transport-snapshot';
import type { PrismaService } from '../../../../prisma/prisma.service';
import type { TelegramLeadPolicy } from './lead-policy.service';

const url = process.env.LEAD_EXECUTOR_TEST_DATABASE_URL;
(url ? describe : describe.skip)('Lead history database-clock lease', () => {
  let db: PrismaClient;
  let second: PrismaClient;
  let workspaceId: string;
  let sourceId: string;
  let accountId: string;
  let bindingKey: string;
  const actor = 'fixture-actor';
  const claim = () => ({ sourceId, token: 'fixture-token', bindingKey });

  beforeAll(() => {
    const parsed = new URL(url!);
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname))
      throw new Error('Lead history tests require isolated local PostgreSQL');
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url! }),
    });
    second = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url! }),
    });
  });
  beforeEach(async () => {
    workspaceId = randomUUID();
    sourceId = randomUUID();
    await db.workspace.create({ data: { id: workspaceId, name: 'Synthetic' } });
    accountId = randomUUID();
    const account = await db.telegramUserAccountIntegration.create({
      data: {
        id: accountId,
        workspaceId,
        label: 'Synthetic',
        apiId: '1',
        apiHashEncrypted: 'fixture',
        apiHashIv: 'fixture',
        apiHashAuthTag: 'fixture',
        status: 'connected',
        isActive: true,
        crmSyncEnabled: true,
        telegramUserId: '42',
        sessionEncrypted: 'fixture',
        sessionIv: 'fixture',
        sessionAuthTag: 'fixture',
      },
    });
    const source = await db.telegramLeadSource.create({
      data: {
        id: sourceId,
        workspaceId,
        type: 'TELEGRAM_CHANNEL',
        accountId,
        channelId: '123456',
        normalizedKey: 'telegram:username:fixture_' + sourceId,
        title: 'Synthetic source',
        accessType: 'SUBSCRIBED_CHANNEL',
        processingReference: 'fixture-policy',
        monitoringActorUserId: actor,
        monitoringState: 'ACTIVE',
      },
    });
    bindingKey = leadHistoryBindingKey(source, account);
    await db.telegramLeadHistoryJob.create({
      data: {
        sourceId,
        workspaceId,
        actorUserId: actor,
        status: HISTORY_RUNNING,
        bindingKey,
        cutoffAt: new Date(),
        leaseToken: claim().token,
        leaseUntil: new Date(Date.now() + 60_000),
      },
    });
  });
  afterEach(async () => {
    await db.workspace.deleteMany({ where: { id: workspaceId } });
  });
  afterAll(async () => {
    await Promise.all([db?.$disconnect(), second?.$disconnect()]);
  });

  it('requires exact actor, workspace and claim', async () => {
    await db.$transaction((tx) =>
      assertLeadHistoryLease(tx, workspaceId, actor, claim()),
    );
    for (const identity of [
      [workspaceId, 'different-actor', claim()],
      [randomUUID(), actor, claim()],
      [workspaceId, actor, { ...claim(), token: 'old' }],
      [workspaceId, actor, { ...claim(), bindingKey: 'f'.repeat(64) }],
    ] as const) {
      await expect(
        db.$transaction((tx) =>
          assertLeadHistoryLease(tx, identity[0], identity[1], identity[2]),
        ),
      ).rejects.toThrow('LEAD_HISTORY_LEASE_LOST');
    }
  });

  it('rejects a waiter whose lease expires while the job row is locked', async () => {
    let begin!: () => void;
    const locked = new Promise<void>((resolve) => {
      begin = resolve;
    });
    const blocker = db.$transaction(async (tx) => {
      await tx.$executeRaw`UPDATE "TelegramLeadHistoryJob" SET "leaseUntil"=(clock_timestamp() AT TIME ZONE 'UTC') + interval '300 milliseconds' WHERE "sourceId"=${sourceId}`;
      begin();
      await tx.$queryRaw`SELECT pg_sleep(0.6)::text`;
    });
    await locked;
    const outcome = second.$transaction((tx) =>
      assertLeadHistoryLease(tx, workspaceId, actor, claim()),
    );
    await expect(outcome).rejects.toThrow('LEAD_HISTORY_LEASE_LOST');
    await blocker;
  });

  it('rolls back a page effect if the lease expires before the final check', async () => {
    await expect(
      db.$transaction(async (tx) => {
        await assertLeadHistoryLease(tx, workspaceId, actor, claim());
        await tx.telegramLeadHistoryJob.updateMany({
          where: { sourceId, workspaceId },
          data: { received: 50 },
        });
        await tx.$executeRaw`UPDATE "TelegramLeadHistoryJob" SET "leaseUntil"=(clock_timestamp() AT TIME ZONE 'UTC') - interval '1 second' WHERE "sourceId"=${sourceId}`;
        await assertLeadHistoryLease(tx, workspaceId, actor, claim());
      }),
    ).rejects.toThrow('LEAD_HISTORY_LEASE_LOST');
    expect(
      await db.telegramLeadHistoryJob.findFirstOrThrow({
        where: { sourceId, workspaceId },
      }),
    ).toMatchObject({ received: 0 });
  });
  it('commits real materials, outbox, and exact cursor together; rejects a repeated page and rolls back on checkpoint failure', async () => {
    const policy = {
      access: jest.fn().mockResolvedValue({ workspaceId }),
      assertProcessing: jest.fn(),
      granted: jest.fn().mockReturnValue(true),
      refresh: jest.fn().mockResolvedValue(undefined),
      source: jest
        .fn()
        .mockImplementation(() =>
          db.telegramLeadSource.findUniqueOrThrow({ where: { id: sourceId } }),
        ),
    } as unknown as TelegramLeadPolicy;
    const ingest = new TelegramLeadIngestService(db as PrismaService, policy);
    const source = await db.telegramLeadSource.findUniqueOrThrow({
      where: { id: sourceId },
    });
    await db.telegramLeadAutoConfig.create({
      data: { workspaceId, sourceId, enabled: true },
    });
    const job = await db.telegramLeadHistoryJob.findFirstOrThrow({
      where: { sourceId, workspaceId },
    });
    const item = {
      externalMessageId: '100',
      text: 'Synthetic historical post',
      publishedAt: new Date().toISOString(),
    };
    const options = {
      expectedTransport: leadTransportSnapshot(source),
      historyLeaseToken: claim().token,
      historyBindingKey: bindingKey,
    };
    const checkpoint = {
      hasMore: true,
      nextBeforeId: 100,
      reachedCutoff: false,
    };
    await expect(
      ingest.ingest(actor, sourceId, [item], {
        ...options,
        historyCheckpoint: () =>
          Promise.reject(new Error('fixture checkpoint failure')),
      }),
    ).rejects.toThrow('fixture checkpoint failure');
    expect(
      await db.telegramLeadObservation.count({
        where: { workspaceId, sourceId },
      }),
    ).toBe(0);
    expect(
      await db.telegramLeadAnalysisQueue.count({
        where: { workspaceId, sourceId },
      }),
    ).toBe(0);
    await ingest.ingest(actor, sourceId, [item], {
      ...options,
      historyCheckpoint: (tx, result) =>
        commitLeadHistoryPage(tx, job, claim().token, result, checkpoint),
    });
    expect(
      await db.telegramLeadObservation.count({
        where: { workspaceId, sourceId },
      }),
    ).toBe(1);
    expect(
      await db.telegramLeadAnalysisQueue.count({
        where: { workspaceId, sourceId },
      }),
    ).toBe(1);
    expect(
      await db.telegramLeadHistoryJob.findUniqueOrThrow({
        where: { id: job.id },
      }),
    ).toMatchObject({ pages: 1, beforeId: 100, received: 1 });
    await expect(
      ingest.ingest(actor, sourceId, [{ ...item, externalMessageId: '99' }], {
        ...options,
        historyCheckpoint: (tx, result) =>
          commitLeadHistoryPage(tx, job, claim().token, result, checkpoint),
      }),
    ).rejects.toThrow('LEAD_HISTORY_LEASE_LOST');
    expect(
      await db.telegramLeadObservation.count({
        where: { workspaceId, sourceId },
      }),
    ).toBe(1);
    expect(
      await db.telegramLeadAnalysisQueue.count({
        where: { workspaceId, sourceId },
      }),
    ).toBe(1);
    const next = await db.telegramLeadHistoryJob.findUniqueOrThrow({
      where: { id: job.id },
    });
    await ingest.ingest(actor, sourceId, [], {
      ...options,
      historyCheckpoint: (tx, result) =>
        commitLeadHistoryPage(tx, next, claim().token, result, {
          hasMore: false,
          nextBeforeId: null,
          reachedCutoff: false,
        }),
    });
    expect(
      await db.telegramLeadHistoryJob.findUniqueOrThrow({
        where: { id: job.id },
      }),
    ).toMatchObject({
      pages: 2,
      status: 'COMPLETED',
      received: 1,
      leaseToken: null,
    });
    expect(
      await db.telegramLeadObservation.count({
        where: { workspaceId, sourceId },
      }),
    ).toBe(1);
  });
  it('recovers a dropped page commit acknowledgement through the real worker without reacquiring the committed page', async () => {
    await db.telegramLeadHistoryJob.updateMany({
      where: { workspaceId, sourceId },
      data: { leaseToken: null, leaseUntil: null },
    });
    const policy = {
      access: jest.fn().mockResolvedValue({ workspaceId }),
      assertProcessing: jest.fn(),
      granted: jest.fn().mockReturnValue(true),
      refresh: jest.fn().mockResolvedValue(undefined),
      source: jest
        .fn()
        .mockImplementation(() =>
          db.telegramLeadSource.findUniqueOrThrow({ where: { id: sourceId } }),
        ),
    } as unknown as TelegramLeadPolicy;
    const ingest = new TelegramLeadIngestService(db as PrismaService, policy);
    await db.telegramLeadAutoConfig.create({
      data: { workspaceId, sourceId, enabled: true },
    });
    const scan = jest.fn(
      async (
        userId: string,
        id: string,
        input: {
          beforeId?: number;
          historyLeaseToken: string;
          historyBindingKey: string;
          historyCheckpoint: LeadHistoryPageCommit;
        },
      ) => {
        const source = await db.telegramLeadSource.findUniqueOrThrow({
          where: { id },
        });
        const first = input.beforeId === undefined;
        const page = {
          hasMore: first,
          nextBeforeId: first ? 100 : null,
          reachedCutoff: false,
        };
        const result = await ingest.ingest(
          userId,
          id,
          [
            {
              externalMessageId: first ? '100' : '99',
              text: first ? 'Synthetic first post' : 'Synthetic second post',
              publishedAt: new Date().toISOString(),
            },
          ],
          {
            historyLeaseToken: input.historyLeaseToken,
            historyBindingKey: input.historyBindingKey,
            expectedTransport: leadTransportSnapshot(source),
            historyCheckpoint: (tx, value) =>
              input.historyCheckpoint(tx, value, page),
          },
        );
        if (first) throw new Error('fixture lost acknowledgement after commit');
        return { ...result, ...page, historyCheckpointed: true };
      },
    );
    const wake = jest.fn();
    const worker = new TelegramLeadHistoryWorker(
      db as PrismaService,
      {
        registerRequestByContextId: jest.fn(),
        resolve: jest.fn().mockResolvedValue({ scan }),
      } as unknown as ModuleRef,
      { stream: new Subject() } as unknown as TelegramLeadTransportEvents,
      {
        get: (key: string) =>
          key === 'INTERNAL_LEAD_DISCOVERY_ENABLED' ? 'true' : undefined,
      } as ConfigService,
      { wake } as unknown as TelegramLeadAnalysisExecutor,
    );
    try {
      worker.wake(workspaceId, sourceId);
      for (let i = 0; i < 300; i++) {
        const job = await db.telegramLeadHistoryJob.findFirstOrThrow({
          where: { workspaceId, sourceId },
        });
        if (job.status === 'COMPLETED' && wake.mock.calls.length === 2) break;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(
        await db.telegramLeadHistoryJob.findFirstOrThrow({
          where: { workspaceId, sourceId },
        }),
      ).toMatchObject({
        status: 'COMPLETED',
        pages: 2,
        received: 2,
        lastErrorCode: null,
      });
      expect(scan).toHaveBeenCalledTimes(2);
      expect(scan.mock.calls[1][2].beforeId).toBe(100);
      expect(wake).toHaveBeenCalledTimes(2);
      expect(
        await db.telegramLeadObservation.count({
          where: { workspaceId, sourceId },
        }),
      ).toBe(2);
      expect(
        await db.telegramLeadAnalysisQueue.count({
          where: { workspaceId, sourceId },
        }),
      ).toBe(2);
    } finally {
      worker.onApplicationShutdown();
    }
  });
  it('does not claim a live DB lease and fences an old worker when another instance takes over', async () => {
    await db.telegramLeadHistoryJob.updateMany({
      where: { workspaceId, sourceId },
      data: { leaseToken: null, leaseUntil: null },
    });
    const policy = {
      access: jest.fn().mockResolvedValue({ workspaceId }),
      assertProcessing: jest.fn(),
      granted: jest.fn().mockReturnValue(true),
      refresh: jest.fn().mockResolvedValue(undefined),
      source: jest
        .fn()
        .mockImplementation(() =>
          db.telegramLeadSource.findUniqueOrThrow({ where: { id: sourceId } }),
        ),
    } as unknown as TelegramLeadPolicy;
    const ingest = new TelegramLeadIngestService(db as PrismaService, policy);
    let enter!: () => void, release!: () => void;
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const scan = (hold: boolean) =>
      jest.fn(
        async (
          userId: string,
          id: string,
          input: {
            historyLeaseToken: string;
            historyBindingKey: string;
            historyCheckpoint: LeadHistoryPageCommit;
          },
        ) => {
          const source = await db.telegramLeadSource.findUniqueOrThrow({
            where: { id },
          });
          if (hold) {
            enter();
            await held;
          }
          const page = {
            hasMore: false,
            nextBeforeId: null,
            reachedCutoff: false,
          };
          const result = await ingest.ingest(
            userId,
            id,
            [
              {
                externalMessageId: hold ? 'old' : 'new',
                text: 'Synthetic page',
                publishedAt: new Date().toISOString(),
              },
            ],
            {
              historyLeaseToken: input.historyLeaseToken,
              historyBindingKey: input.historyBindingKey,
              expectedTransport: leadTransportSnapshot(source),
              historyCheckpoint: (tx, value) =>
                input.historyCheckpoint(tx, value, page),
            },
          );
          return { ...result, ...page, historyCheckpointed: true };
        },
      );
    const makeWorker = (
      client: PrismaClient,
      transport: ReturnType<typeof scan>,
    ) =>
      new TelegramLeadHistoryWorker(
        client as PrismaService,
        {
          registerRequestByContextId: jest.fn(),
          resolve: jest.fn().mockResolvedValue({ scan: transport }),
        } as unknown as ModuleRef,
        { stream: new Subject() } as unknown as TelegramLeadTransportEvents,
        {
          get: (key: string) =>
            key === 'INTERNAL_LEAD_DISCOVERY_ENABLED' ? 'true' : undefined,
        } as ConfigService,
      );
    const firstScan = scan(true),
      secondScan = scan(false);
    const firstWorker = makeWorker(db, firstScan),
      secondWorker = makeWorker(second, secondScan);
    try {
      firstWorker.wake(workspaceId, sourceId);
      await entered;
      await second.$executeRaw`UPDATE "TelegramLeadHistoryJob" SET "leaseUntil"=(clock_timestamp() AT TIME ZONE 'UTC') + interval '600 milliseconds' WHERE "sourceId"=${sourceId}`;
      secondWorker.wake(workspaceId, sourceId);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(secondScan).not.toHaveBeenCalled();
      // No second explicit wake: the loser must recover from the persisted due time.
      for (let i = 0; i < 300; i++) {
        const job = await db.telegramLeadHistoryJob.findFirstOrThrow({
          where: { workspaceId, sourceId },
        });
        if (job.status === 'COMPLETED') break;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      release();
      // Wait for the delayed old RPC to reach the fenced transaction.
      const old = firstScan.mock.results[0]?.value as Promise<unknown>;
      await expect(old).rejects.toThrow('LEAD_HISTORY_LEASE_LOST');
      expect(
        await db.telegramLeadHistoryJob.findFirstOrThrow({
          where: { workspaceId, sourceId },
        }),
      ).toMatchObject({
        status: 'COMPLETED',
        pages: 1,
        received: 1,
        lastErrorCode: null,
      });
      const rows = await db.telegramLeadObservation.findMany({
        where: { workspaceId, sourceId },
        select: { externalMessageId: true },
      });
      expect(rows).toEqual([{ externalMessageId: 'new' }]);
      expect(secondScan).toHaveBeenCalledTimes(1);
    } finally {
      release();
      firstWorker.onApplicationShutdown();
      secondWorker.onApplicationShutdown();
    }
  });
  it('isolates bound admissions from the old worker status lane and prevents downgrade', async () => {
    expect(
      await second.telegramLeadHistoryJob.findMany({
        where: { workspaceId, status: { in: ['RUNNING', 'PAUSING'] } },
      }),
    ).toEqual([]);
    expect(
      await second.telegramLeadHistoryJob.updateMany({
        where: { workspaceId, sourceId, status: 'RUNNING' },
        data: {
          leaseToken: 'old-worker',
          leaseUntil: new Date(Date.now() + 60_000),
        },
      }),
    ).toMatchObject({ count: 0 });
    await expect(
      second.telegramLeadHistoryJob.updateMany({
        where: { workspaceId, sourceId },
        data: { status: 'RUNNING' },
      }),
    ).rejects.toThrow();
    expect(
      await db.telegramLeadHistoryJob.findFirstOrThrow({
        where: { workspaceId, sourceId },
      }),
    ).toMatchObject({
      status: HISTORY_RUNNING,
      bindingKey,
      leaseToken: claim().token,
    });
  });

  it.each(['session', 'source'] as const)(
    'rolls back a historical page after the pinned %s changes',
    async (change) => {
      const policy = {
        access: jest.fn().mockResolvedValue({ workspaceId }),
        assertProcessing: jest.fn(),
        granted: jest.fn().mockReturnValue(true),
        refresh: jest.fn().mockResolvedValue(undefined),
        source: jest.fn().mockImplementation(() =>
          db.telegramLeadSource.findUniqueOrThrow({
            where: { id: sourceId },
          }),
        ),
      } as unknown as TelegramLeadPolicy;
      const ingest = new TelegramLeadIngestService(db as PrismaService, policy);
      const source = await db.telegramLeadSource.findUniqueOrThrow({
        where: { id: sourceId },
      });
      const job = await db.telegramLeadHistoryJob.findFirstOrThrow({
        where: { workspaceId, sourceId },
      });
      if (change === 'session')
        await second.telegramUserAccountIntegration.update({
          where: { id: accountId },
          data: { sessionEncrypted: 'different-synthetic-session' },
        });
      else
        await second.telegramLeadSource.update({
          where: { id: sourceId },
          data: { processingReference: 'changed-fixture-policy' },
        });
      await expect(
        ingest.ingest(
          actor,
          sourceId,
          [
            {
              externalMessageId: '101',
              text: 'Synthetic history',
              publishedAt: new Date().toISOString(),
            },
          ],
          {
            historyLeaseToken: claim().token,
            historyBindingKey: bindingKey,
            expectedTransport: leadTransportSnapshot(source),
            historyCheckpoint: (tx, result) =>
              commitLeadHistoryPage(tx, job, claim().token, result, {
                hasMore: false,
                reachedCutoff: false,
                nextBeforeId: null,
              }),
          },
        ),
      ).rejects.toThrow('LEAD_HISTORY_SOURCE_CHANGED');
      expect(
        await db.telegramLeadObservation.count({
          where: { workspaceId, sourceId },
        }),
      ).toBe(0);
      expect(
        await db.telegramLeadAnalysisQueue.count({
          where: { workspaceId, sourceId },
        }),
      ).toBe(0);
      expect(
        await db.telegramLeadHistoryJob.findFirstOrThrow({
          where: { workspaceId, sourceId },
        }),
      ).toMatchObject({ pages: 0, beforeId: null, bindingKey });
    },
  );
  it('refuses to resume a paused cursor after account rotation and admits a new exact binding only on an explicit fresh start', async () => {
    await db.telegramLeadHistoryJob.updateMany({
      where: { workspaceId, sourceId },
      data: {
        status: 'PAUSED',
        pages: 2,
        beforeId: 100,
        leaseToken: null,
        leaseUntil: null,
      },
    });
    const policy = {
      source: jest
        .fn()
        .mockImplementation(() =>
          db.telegramLeadSource.findUniqueOrThrow({ where: { id: sourceId } }),
        ),
      assertProcessing: jest.fn(),
      account: jest.fn().mockResolvedValue({ id: accountId, workspaceId }),
    } as unknown as TelegramLeadPolicy;
    const worker = { wake: jest.fn() };
    const jobs = new TelegramLeadHistoryJobService(
      db as PrismaService,
      policy,
      worker as unknown as TelegramLeadHistoryWorker,
      {
        liveAccountIds: () => [accountId],
      } as unknown as TelegramCrmRuntimeManager,
    );
    await second.telegramUserAccountIntegration.update({
      where: { id: accountId },
      data: { sessionEncrypted: 'rotated-fixture-session' },
    });
    await expect(jobs.resume(actor, sourceId)).rejects.toThrow(
      'LEAD_HISTORY_SOURCE_CHANGED',
    );
    expect(worker.wake).not.toHaveBeenCalled();
    expect(
      await db.telegramLeadHistoryJob.findFirstOrThrow({
        where: { workspaceId, sourceId },
      }),
    ).toMatchObject({ status: 'PAUSED', pages: 2, beforeId: 100, bindingKey });
    // Explicit terminal/restart path; the immutable command receipt is a separate slice.
    await db.telegramLeadHistoryJob.updateMany({
      where: { workspaceId, sourceId },
      data: { status: 'FAILED' },
    });
    const result = await jobs.start(actor, sourceId);
    expect(result).toMatchObject({ status: 'RUNNING', pages: 0, received: 0 });
    const next = await db.telegramLeadHistoryJob.findFirstOrThrow({
      where: { workspaceId, sourceId },
    });
    expect(next.status).toBe(HISTORY_RUNNING);
    expect(next.bindingKey).not.toBe(bindingKey);
    expect(next.beforeId).toBeNull();
    expect(worker.wake).toHaveBeenCalledTimes(1);
  });
});
