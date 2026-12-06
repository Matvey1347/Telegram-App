import {
  isLeadManualRecovery,
  leadRecoverySourceAllowed,
} from './lead-recovery-mode';
import {
  Injectable,
  Logger,
  Optional,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ContextIdFactory, ModuleRef } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import type { Prisma, TelegramLeadHistoryJob } from '@prisma/client';
import {
  isRetryableLeadHistoryDbError,
  lockLeadHistoryClock,
} from './lead-history-lease';
import type { Subscription } from 'rxjs';
import { PrismaService } from '../../../../prisma/prisma.service';
import { TelegramLeadTransportEvents } from '../../../../telegram/shared/mtproto/telegram-lead-transport-events';
import { TelegramLeadTransportService } from './lead-transport.service';
import { TelegramLeadAnalysisExecutor } from './lead-analysis-executor.service';
import { commitLeadHistoryPage } from './lead-history-page';
import {
  HISTORY_RUNNING,
  HISTORY_PAUSING,
  HISTORY_RECOVERY_STATES,
} from './lead-history-status';

const LEASE_MS = 120_000;
type Identity = { workspaceId: string; sourceId: string };

/** One in-process bounded queue, activated only by explicit work and startup recovery. */
@Injectable()
export class TelegramLeadHistoryWorker
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(TelegramLeadHistoryWorker.name);
  private readonly queue = new Map<string, Identity>();
  private readonly deferred = new Map<string, Identity & { due: number }>();
  private readonly running = new Set<string>();
  private readonly rerun = new Set<string>();
  private readonly failureDelay = new Map<string, number>();
  private timer?: NodeJS.Timeout;
  private subscription?: Subscription;
  private stopped = false;
  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
    private readonly events: TelegramLeadTransportEvents,
    private readonly config: ConfigService,
    @Optional() private readonly executor?: TelegramLeadAnalysisExecutor,
  ) {}
  async onApplicationBootstrap() {
    if (
      this.config.get<string>('INTERNAL_LEAD_DISCOVERY_ENABLED') !== 'true' ||
      isLeadManualRecovery(this.config)
    )
      return;
    this.subscription = this.events.stream.subscribe((event) => {
      if (event.type === 'connected')
        void this.wakeAccount(event.workspaceId, event.accountId).catch(() =>
          this.logger.warn('LEAD_HISTORY_RECONNECT_UNAVAILABLE'),
        );
    });
    const jobs = await this.prisma.telegramLeadHistoryJob.findMany({
      where: { status: { in: HISTORY_RECOVERY_STATES } },
      select: { workspaceId: true, sourceId: true },
      orderBy: { id: 'asc' },
      take: 10001,
    });
    if (jobs.length > 10000) {
      this.logger.warn('LEAD_HISTORY_RECOVERY_LIMIT');
    }
    for (const job of jobs.slice(0, 10000))
      this.wake(job.workspaceId, job.sourceId);
  }
  onApplicationShutdown() {
    this.stopped = true;
    this.subscription?.unsubscribe();
    if (this.timer) clearTimeout(this.timer);
    this.queue.clear();
    this.deferred.clear();
    this.rerun.clear();
    this.failureDelay.clear();
  }
  private key(id: Identity) {
    return `${id.workspaceId}:${id.sourceId}`;
  }
  wake(workspaceId: string, sourceId: string) {
    if (
      this.stopped ||
      this.config.get<string>('INTERNAL_LEAD_DISCOVERY_ENABLED') !== 'true' ||
      isLeadManualRecovery(this.config) ||
      !leadRecoverySourceAllowed(this.config, sourceId)
    )
      return;
    const id = { workspaceId, sourceId },
      key = this.key(id);
    if (this.deferred.delete(key)) {
      if (this.timer) clearTimeout(this.timer);
      this.timer = undefined;
      if (this.deferred.size) this.deferTimer();
    }
    if (this.running.has(key)) {
      this.rerun.add(key);
      return;
    }
    this.queue.set(key, id);
    this.drain();
  }
  private drain() {
    while (!this.stopped && this.running.size < 2 && this.queue.size) {
      const entry = this.queue.entries().next();
      if (entry.done) return;
      const [key, id] = entry.value;
      this.queue.delete(key);
      this.running.add(key);
      void this.run(id)
        .then(() => {
          this.failureDelay.delete(key);
        })
        .catch(() => {
          this.logger.warn('LEAD_HISTORY_WORKER_UNAVAILABLE');
          if (this.stopped) return;
          const delay = Math.min(
            300_000,
            (this.failureDelay.get(key) ?? 7_500) * 2,
          );
          this.failureDelay.set(key, delay);
          this.defer(id, Date.now() + delay);
        })
        .finally(() => {
          this.running.delete(key);
          if (this.rerun.delete(key)) this.wake(id.workspaceId, id.sourceId);
          this.drain();
        });
    }
  }
  private defer(id: Identity, due: number) {
    if (this.stopped) return;
    this.deferred.set(this.key(id), { ...id, due });
    if (this.timer) clearTimeout(this.timer);
    const earliest = Math.min(...[...this.deferred.values()].map((v) => v.due));
    this.timer = setTimeout(
      () => {
        this.timer = undefined;
        const now = Date.now();
        for (const [key, value] of this.deferred)
          if (value.due <= now) {
            this.deferred.delete(key);
            this.wake(value.workspaceId, value.sourceId);
          }
        if (this.deferred.size) this.deferTimer();
      },
      Math.max(1, earliest - Date.now()),
    );
    this.timer.unref?.();
  }
  private deferTimer() {
    const first = [...this.deferred.values()].sort((a, b) => a.due - b.due)[0];
    if (first) this.defer(first, first.due);
  }
  private async wakeAccount(workspaceId: string, accountId: string) {
    if (this.stopped) return;
    const jobs = await this.prisma.telegramLeadHistoryJob.findMany({
      where: {
        workspaceId,
        status: { in: [HISTORY_RUNNING, 'RUNNING'] },
        source: { accountId },
      },
      select: { workspaceId: true, sourceId: true },
      take: 1000,
    });
    for (const job of jobs) this.wake(job.workspaceId, job.sourceId);
  }
  private async transport(userId: string, workspaceId: string) {
    const contextId = ContextIdFactory.create();
    this.moduleRef.registerRequestByContextId(
      { headers: { 'x-workspace-id': workspaceId }, user: { sub: userId } },
      contextId,
    );
    return this.moduleRef.resolve(TelegramLeadTransportService, contextId, {
      strict: false,
    });
  }
  private async clockedUpdate(
    id: Identity,
    change: (now: Date) => {
      where: Prisma.TelegramLeadHistoryJobWhereInput;
      data: Prisma.TelegramLeadHistoryJobUpdateManyMutationInput;
    },
  ) {
    return this.prisma.$transaction(async (tx) => {
      const now = await lockLeadHistoryClock(tx, id);
      if (!now) return { count: 0 };
      const input = change(now);
      return tx.telegramLeadHistoryJob.updateMany({
        where: { ...input.where, ...id },
        data: input.data,
      });
    });
  }

  private async run(id: Identity) {
    const key = {
      sourceId_workspaceId: {
        sourceId: id.sourceId,
        workspaceId: id.workspaceId,
      },
    };
    const token = randomUUID();
    const admission = await this.prisma.$transaction(async (tx) => {
      const now = await lockLeadHistoryClock(tx, id);
      if (!now) return null;
      const current = await tx.telegramLeadHistoryJob.findUnique({
        where: key,
      });
      if (!current || !HISTORY_RECOVERY_STATES.includes(current.status))
        return null;
      if (current.leaseUntil && current.leaseUntil > now)
        return {
          delay: current.leaseUntil.getTime() - now.getTime() + 1,
          job: null,
        };
      if (!current.bindingKey) {
        // An old binary did not record the source/session binding. Never
        // continue a potentially unrelated cursor under a newly pinned identity.
        await tx.telegramLeadHistoryJob.updateMany({
          where: {
            ...id,
            status: { in: ['RUNNING', 'PAUSING'] },
            bindingKey: null,
          },
          data: {
            status: 'FAILED',
            lastErrorCode: 'LEAD_HISTORY_LEGACY_BINDING_UNPROVEN',
            hasGaps: true,
            leaseToken: null,
            leaseUntil: null,
          },
        });
        return null;
      }
      if (current.status === HISTORY_PAUSING) {
        await tx.telegramLeadHistoryJob.updateMany({
          where: { ...id, status: HISTORY_PAUSING },
          data: { status: 'PAUSED', leaseToken: null, leaseUntil: null },
        });
        return null;
      }
      const claimed = await tx.telegramLeadHistoryJob.updateMany({
        where: { ...id, status: HISTORY_RUNNING },
        data: {
          leaseToken: token,
          leaseUntil: new Date(now.getTime() + LEASE_MS),
        },
      });
      return claimed.count ? { delay: 0, job: current } : null;
    });
    if (!admission) return;
    if (!admission.job) {
      this.defer(id, Date.now() + admission.delay);
      return;
    }
    let job: TelegramLeadHistoryJob | null = admission.job;
    let admittedPage: TelegramLeadHistoryJob | null = null;
    try {
      while (!this.stopped) {
        job = await this.prisma.telegramLeadHistoryJob.findUnique({
          where: key,
        });
        if (
          !job?.bindingKey ||
          job.leaseToken !== token ||
          job.status !== HISTORY_RUNNING
        )
          break;
        const admitted = await this.clockedUpdate(id, (now) => ({
          where: {
            ...id,
            status: HISTORY_RUNNING,
            leaseToken: token,
            leaseUntil: { gt: now },
          },
          data: { leaseUntil: new Date(now.getTime() + LEASE_MS) },
        }));
        if (!admitted.count || this.stopped) break;
        const transport = await this.transport(job.actorUserId, id.workspaceId);
        if (this.stopped) break;
        const pageJob = job;
        admittedPage = pageJob;
        const page = await transport.scan(job.actorUserId, id.sourceId, {
          limit: 50,
          beforeId: job.beforeId ?? undefined,
          cutoffAt: job.cutoffAt,
          historyLeaseToken: token,
          historyBindingKey: job.bindingKey,
          historyCheckpoint: (tx, result, meta) =>
            commitLeadHistoryPage(tx, pageJob, token, result, meta),
        });
        if (!page.historyCheckpointed)
          throw new Error('LEAD_HISTORY_CHECKPOINT_MISSING');
        this.executor?.wake({
          userId: job.actorUserId,
          workspaceId: id.workspaceId,
          sourceId: id.sourceId,
        });
        admittedPage = null;
        if (page.reachedCutoff || !page.hasMore) break;
      }
    } catch (error) {
      // A lost transaction acknowledgement is not evidence that the page failed.
      // Read committed progress before settling a still-live claim.
      if (admittedPage) {
        const persisted = await this.prisma.telegramLeadHistoryJob.findUnique({
          where: key,
        });
        if (
          persisted &&
          persisted.actorUserId === admittedPage.actorUserId &&
          persisted.bindingKey === admittedPage.bindingKey &&
          persisted.generationId === admittedPage.generationId &&
          persisted.startedAt.getTime() === admittedPage.startedAt.getTime() &&
          persisted.pages === admittedPage.pages + 1
        ) {
          this.executor?.wake({
            userId: persisted.actorUserId,
            workspaceId: id.workspaceId,
            sourceId: id.sourceId,
          });
          if (persisted.leaseToken === token) {
            const released = await this.clockedUpdate(id, () => ({
              where: {
                ...id,
                status: HISTORY_RUNNING,
                leaseToken: token,
                pages: persisted.pages,
                beforeId: persisted.beforeId,
              },
              data: { leaseToken: null, leaseUntil: null },
            }));
            if (released.count) this.wake(id.workspaceId, id.sourceId);
          }
          return;
        }
      }
      if (isRetryableLeadHistoryDbError(error)) {
        // The progress reconciliation above established that this page did not
        // commit (or ownership has changed). Release only our exact claim.
        await this.clockedUpdate(id, () => ({
          where: { ...id, status: HISTORY_RUNNING, leaseToken: token },
          data: { leaseToken: null, leaseUntil: null },
        }));
        throw error;
      }
      const message = error instanceof Error ? error.message : '';
      const code = /LEAD_EXISTING_LIVE_ACCOUNT_REQUIRED/.test(message)
        ? 'ACCOUNT_NOT_CONNECTED'
        : /LEAD_DAILY_POST_QUOTA/.test(message)
          ? 'LEAD_DAILY_POST_QUOTA'
          : /LEAD_HISTORY_SOURCE_CHANGED|LEAD_HISTORY_ACCOUNT_IDENTITY_UNVERIFIED/.test(
                message,
              )
            ? 'LEAD_HISTORY_SOURCE_CHANGED'
            : /LEAD_HISTORY_ACCESS_REVOKED/.test(message)
              ? 'LEAD_HISTORY_ACCESS_REVOKED'
              : 'LEAD_HISTORY_FAILED';
      await this.clockedUpdate(id, (now) => ({
        where: {
          ...id,
          status: HISTORY_RUNNING,
          leaseToken: token,
          leaseUntil: { gt: now },
        },
        data: {
          status:
            code === 'ACCOUNT_NOT_CONNECTED'
              ? HISTORY_RUNNING
              : [
                    'LEAD_DAILY_POST_QUOTA',
                    'LEAD_HISTORY_SOURCE_CHANGED',
                  ].includes(code)
                ? 'PAUSED'
                : 'FAILED',
          lastErrorCode: code,
          ...([
            'LEAD_HISTORY_SOURCE_CHANGED',
            'LEAD_HISTORY_ACCESS_REVOKED',
          ].includes(code)
            ? { hasGaps: true }
            : {}),
          leaseToken: null,
          leaseUntil: null,
        },
      }));
      if (
        ['LEAD_HISTORY_SOURCE_CHANGED', 'LEAD_HISTORY_ACCESS_REVOKED'].includes(
          code,
        )
      )
        await this.clockedUpdate(id, (now) => ({
          where: {
            ...id,
            status: HISTORY_PAUSING,
            leaseToken: token,
            leaseUntil: { gt: now },
          },
          data: {
            status: 'PAUSED',
            lastErrorCode: code,
            hasGaps: true,
            leaseToken: null,
            leaseUntil: null,
          },
        }));
    } finally {
      if (this.stopped && !admittedPage) {
        await this.clockedUpdate(id, () => ({
          where: { ...id, status: HISTORY_RUNNING, leaseToken: token },
          data: { leaseToken: null, leaseUntil: null },
        }));
      }
      if (!this.stopped) {
        const expired = await this.clockedUpdate(id, (now) => ({
          where: {
            ...id,
            status: HISTORY_RUNNING,
            leaseToken: token,
            leaseUntil: { lte: now },
          },
          data: {
            status: HISTORY_RUNNING,
            lastErrorCode: 'LEAD_HISTORY_LEASE_EXPIRED',
            leaseToken: null,
            leaseUntil: null,
          },
        }));
        if (expired.count) this.defer(id, Date.now() + 1000);
      }
      await this.clockedUpdate(id, () => ({
        where: { ...id, status: HISTORY_PAUSING, leaseToken: token },
        data: { status: 'PAUSED', leaseToken: null, leaseUntil: null },
      }));
    }
  }
}
