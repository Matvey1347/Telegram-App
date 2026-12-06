import {
  isLeadManualRecovery,
  leadRecoverySourceAllowed,
} from './lead-recovery-mode';
import {
  Injectable,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { ContextIdFactory, ModuleRef } from '@nestjs/core';
import { PrismaService } from '../../../../prisma/prisma.service';
import { TelegramLeadAnalysisService } from './lead-analysis.service';
import { TelegramLeadReconciliationService } from './lead-reconciliation.service';
import {
  claimLeadAnalysis,
  claimSelectedLeadAnalysis,
  expireLeadAnalysisClaims,
  finishLeadAnalysisClaim,
  recoverDurableLeadClaims,
} from './lead-analysis-claim';
import { routeLeadAnalysis } from './lead-analysis-routing';
import { persistLeadPromotion } from './lead-promotion-persistence';
import { TelegramLeadPolicy } from './lead-policy.service';
import { TelegramLeadCandidateService } from './lead-candidate.service';
import { TelegramCrmRuntimeManager } from '../telegram-crm-runtime-manager.service';

const LEASE_MS = 15 * 60_000;
const BATCH_SIZE = 50;
type SourceWork = { userId: string; workspaceId: string; sourceId: string };

export function leadSourceFailureStopsDrain(code?: string) {
  return Boolean(
    code &&
    /^(?:AI_BUDGET_|AI_REQUEST_BUDGET_|AI_AUTOMATIC_DISABLED|AI_PROVIDER_(?:TRANSPORT|UNAVAILABLE|RATE_LIMITED|MODEL_UNAVAILABLE)|AI_TIMEOUT|LEAD_PROCESSING_NOT_APPROVED|LEAD_AUTOMATION_NOT_AUTHORIZED|LEAD_AUTOMATION_PAUSED|LEAD_SOURCE_CHANGED|LEAD_CLAIM_LOST|LEAD_CLAIM_INVALID|AI_WORKSPACE_MISMATCH)/.test(
      code,
    ),
  );
}

export function leadSourceFailureDisablesSource(code?: string) {
  return ![
    'LEAD_CLAIM_LOST',
    'LEAD_AUTOMATION_PAUSED',
    'AI_AUTOMATIC_DISABLED',
  ].includes(code ?? '');
}

/** In-process, bounded drain. Durable claims protect work across API instances. */
@Injectable()
export class TelegramLeadAnalysisExecutor
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(TelegramLeadAnalysisExecutor.name);
  private readonly pending = new Map<string, SourceWork>();
  private readonly running = new Set<string>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private stopped = false;
  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
    private readonly config: ConfigService,
  ) {}
  private key(work: SourceWork) {
    return `${work.workspaceId}:${work.sourceId}`;
  }
  async onApplicationBootstrap() {
    if (
      this.config.get<string>('INTERNAL_LEAD_DISCOVERY_ENABLED') !== 'true' ||
      isLeadManualRecovery(this.config)
    )
      return;
    let cursor: { sourceId: string; workspaceId: string } | undefined;
    do {
      const sources = await this.prisma.telegramLeadAutoConfig.findMany({
        where: { enabled: true },
        orderBy: [{ sourceId: 'asc' }, { workspaceId: 'asc' }],
        take: 500,
        ...(cursor
          ? { cursor: { sourceId_workspaceId: cursor }, skip: 1 }
          : {}),
        select: {
          workspaceId: true,
          sourceId: true,
          source: { select: { monitoringActorUserId: true } },
        },
      });
      for (const source of sources)
        this.wake({
          workspaceId: source.workspaceId,
          sourceId: source.sourceId,
          userId: source.source.monitoringActorUserId,
        });
      const last = sources.length === 500 ? sources.at(-1) : undefined;
      cursor = last
        ? { sourceId: last.sourceId, workspaceId: last.workspaceId }
        : undefined;
    } while (cursor && !this.stopped);
  }
  onApplicationShutdown() {
    this.stopped = true;
    this.pending.clear();
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }
  wake(work: SourceWork) {
    if (
      this.stopped ||
      this.config.get<string>('INTERNAL_LEAD_DISCOVERY_ENABLED') !== 'true' ||
      isLeadManualRecovery(this.config) ||
      !leadRecoverySourceAllowed(this.config, work.sourceId)
    )
      return;
    this.pending.set(this.key(work), work);
    this.drain();
  }
  private async authorizedBinding(
    work: SourceWork,
    policy: TelegramLeadPolicy,
  ) {
    const source = await policy.recheckAi(work.userId, work.sourceId);
    policy.assertProcessing(source, 'ai', true);
    if (
      source.workspaceId !== work.workspaceId ||
      source.monitoringActorUserId !== work.userId
    )
      throw new ForbiddenException('LEAD_AUTOMATION_NOT_AUTHORIZED');
    return {
      actorUserId: work.userId,
      bindingRevision: source.bindingRevision,
    };
  }
  /** Only explicit authorized user actions reopen known-safe failures. */
  async retrySafeFailures(work: SourceWork) {
    const { policy } = await this.services(work);
    const binding = await this.authorizedBinding(work, policy);
    await recoverDurableLeadClaims(
      this.prisma,
      work.workspaceId,
      work.sourceId,
      binding,
      'FAILED',
    );
  }
  private async stopSource(work: SourceWork, bindingRevision: number) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "TelegramLeadSource" WHERE id=${work.sourceId} AND "workspaceId"=${work.workspaceId} FOR UPDATE`,
      );
      await tx.telegramLeadAutoConfig.updateMany({
        where: {
          sourceId: work.sourceId,
          workspaceId: work.workspaceId,
          enabled: true,
          source: { bindingRevision, monitoringActorUserId: work.userId },
        },
        data: { enabled: false },
      });
    });
  }
  private defer(work: SourceWork, due: Date) {
    const key = this.key(work);
    if (this.timers.has(key) || this.stopped) return;
    const timer = setTimeout(
      () => {
        this.timers.delete(key);
        this.wake(work);
      },
      Math.max(1, due.getTime() - Date.now() + 1),
    );
    timer.unref?.();
    this.timers.set(key, timer);
  }
  private drain() {
    for (const [key, work] of this.pending) {
      if (this.running.size >= 2) return;
      if (this.running.has(key)) continue;
      this.pending.delete(key);
      this.running.add(key);
      void this.runSource(work)
        .then((more) => {
          if (more && !this.stopped) this.pending.set(key, work);
        })
        .catch(() => this.logger.warn('LEAD_ANALYSIS_EXECUTOR_FAILED'))
        .finally(() => {
          this.running.delete(key);
          if (!this.stopped) this.drain();
        });
    }
  }
  private async services(work: SourceWork) {
    const context = ContextIdFactory.create();
    this.moduleRef.registerRequestByContextId(
      {
        headers: { 'x-workspace-id': work.workspaceId },
        user: { sub: work.userId },
      },
      context,
    );
    const analysis = await this.moduleRef.resolve(
      TelegramLeadAnalysisService,
      context,
      { strict: false },
    );
    const reconciliation = await this.moduleRef.resolve(
      TelegramLeadReconciliationService,
      context,
      { strict: false },
    );
    const policy = await this.moduleRef.resolve(TelegramLeadPolicy, context, {
      strict: false,
    });
    const candidates = await this.moduleRef.resolve(
      TelegramLeadCandidateService,
      context,
      { strict: false },
    );
    const runtime = await this.moduleRef.resolve(
      TelegramCrmRuntimeManager,
      context,
      { strict: false },
    );
    return { analysis, reconciliation, policy, candidates, runtime };
  }
  /** On-demand acceptance only; the normal recovery mode never uses this path. */
  async runSelected(work: SourceWork, observationIds: string[]) {
    if (!isLeadManualRecovery(this.config))
      throw new ConflictException('LEAD_MANUAL_RECOVERY_REQUIRED');
    if (
      !observationIds.length ||
      observationIds.length > 30 ||
      new Set(observationIds).size !== observationIds.length ||
      observationIds.some(
        (id) => typeof id !== 'string' || !id.length || id.length > 100,
      )
    )
      throw new BadRequestException('LEAD_ANALYZE_LIMIT');
    const results: Array<{
      observationId: string;
      outcome: 'processed' | 'skipped' | 'failed';
      candidateId: string | null;
      status: string | null;
      queueStatus: string | null;
    }> = [];
    for (const observationId of observationIds) {
      const processed = await this.runSource(work, observationId);
      const row = await this.prisma.telegramLeadObservation.findFirst({
        where: {
          id: observationId,
          workspaceId: work.workspaceId,
          sourceId: work.sourceId,
        },
        select: { candidateId: true, processingStatus: true },
      });
      const queue = await this.prisma.telegramLeadAnalysisQueue.findFirst({
        where: {
          workspaceId: work.workspaceId,
          sourceId: work.sourceId,
          observationId,
        },
        orderBy: { createdAt: 'desc' },
        select: { status: true },
      });
      results.push({
        observationId,
        outcome: !processed
          ? 'skipped'
          : queue?.status === 'FAILED'
            ? 'failed'
            : 'processed',
        candidateId: row?.candidateId ?? null,
        status: row?.processingStatus ?? null,
        queueStatus: queue?.status ?? null,
      });
    }
    return { results };
  }
  /** Performs at most one reconciliation page and 50 queued observations. */
  async runSource(work: SourceWork, selectedObservationId?: string) {
    const { analysis, reconciliation, policy, candidates, runtime } =
      await this.services(work);
    const page = selectedObservationId
      ? { blocked: false, complete: true }
      : await reconciliation.reconcilePage(work.userId, work.sourceId);
    if (page.blocked) return false;
    // Authorization precedes recovery writes. Keep the authorized source
    // revision through the drain rather than claiming work after a rebind.
    const binding = selectedObservationId
      ? null
      : await this.authorizedBinding(work, policy);
    if (binding) {
      await expireLeadAnalysisClaims(
        this.prisma,
        work.workspaceId,
        work.sourceId,
      );
      await recoverDurableLeadClaims(
        this.prisma,
        work.workspaceId,
        work.sourceId,
        binding,
      );
    }
    for (
      let i = 0;
      i < (selectedObservationId ? 1 : BATCH_SIZE) && !this.stopped;
      i++
    ) {
      const claim = selectedObservationId
        ? await claimSelectedLeadAnalysis(
            this.prisma,
            work.workspaceId,
            work.sourceId,
            work.userId,
            selectedObservationId,
            LEASE_MS,
          )
        : await claimLeadAnalysis(
            this.prisma,
            work.workspaceId,
            work.sourceId,
            LEASE_MS,
            binding!,
          );
      if (!claim) {
        const active = await this.prisma.telegramLeadAnalysisQueue.findFirst({
          where: {
            workspaceId: work.workspaceId,
            sourceId: work.sourceId,
            status: 'RUNNING',
            claimUntil: { not: null },
          },
          orderBy: { claimUntil: 'asc' },
          select: { claimUntil: true },
        });
        if (active?.claimUntil && !selectedObservationId)
          this.defer(work, active.claimUntil);
        return !page.complete && !active;
      }
      let aiAttempted = false;
      try {
        if (claim.actorUserId !== work.userId)
          throw new Error('LEAD_CLAIM_INVALID');
        // Do not re-route a paid recovery through duplicate/prefilter
        // decisions that could overwrite the exact settled result.
        const route = claim.durableRecovery
          ? null
          : await routeLeadAnalysis(this.prisma, policy, claim);
        if (
          route?.decision === 'NEEDS_METADATA' ||
          route?.decision === 'NEEDS_MEDIA_ANALYSIS' ||
          route?.decision === 'SAFE_SKIP'
        ) {
          const updated = await finishLeadAnalysisClaim(
            this.prisma,
            claim,
            route.decision === 'SAFE_SKIP' ? 'COMPLETED' : route.decision,
          );
          if (!updated) return false;
          continue;
        }
        if (route?.deterministicTitle) {
          await policy.recheckAi(work.userId, work.sourceId);
          await candidates.materialCandidate(
            work.workspaceId,
            work.userId,
            claim.observationId,
            { title: route.deterministicTitle, contacts: [] },
            claim.contentHash,
            'ai',
            true,
            route.sourceSnapshot,
            claim,
          );
          if (!selectedObservationId)
            await persistLeadPromotion(this.prisma, policy, claim);
          const updated = await finishLeadAnalysisClaim(
            this.prisma,
            claim,
            'COMPLETED',
          );
          if (!updated) return false;
          continue;
        }
        if (route?.decision === 'LIKELY_AD' && route.textCandidate) {
          const source = await policy.recheckAi(work.userId, work.sourceId);
          policy.assertProcessing(source, 'ingest', true);
          let profile:
            | {
                channelId: string;
                username: string;
                about: string;
                pinned?: { id: number; text: string };
              }
            | undefined;
          if (
            route.textCandidate.telegramUsername &&
            !/_bot$/i.test(route.textCandidate.telegramUsername) &&
            source.accountId &&
            runtime
          ) {
            try {
              profile = await runtime.withLiveAccountHandle(
                work.workspaceId,
                source.accountId,
                async (handle) =>
                  handle.leadDiscovery?.publicProfile?.(
                    route.textCandidate!.telegramUsername!,
                  ),
              );
            } catch {
              /* Unavailable or protected targets remain unverified. */
            }
          }
          await policy.recheckAi(work.userId, work.sourceId);
          await candidates.materialCandidate(
            work.workspaceId,
            work.userId,
            claim.observationId,
            route.textCandidate,
            claim.contentHash,
            'ai',
            true,
            route.sourceSnapshot,
            claim,
            route.textCandidate.title,
            profile,
          );
        }
        if (route?.decision === 'LIKELY_AD' && !route.textCandidate) {
          await policy.recheckAi(work.userId, work.sourceId);
          await candidates.materialCandidate(
            work.workspaceId,
            work.userId,
            claim.observationId,
            {
              title: 'Неустановленный проект',
              contacts: route.directContacts,
            },
            claim.contentHash,
            'ai',
            true,
            route.sourceSnapshot,
            claim,
            undefined,
            undefined,
            true,
          );
        }
        if (route && ['LIKELY_AD', 'LIKELY_VP'].includes(route.decision)) {
          const updated = await finishLeadAnalysisClaim(
            this.prisma,
            claim,
            'NEEDS_REVIEW',
          );
          if (!updated) return false;
          continue;
        }
        // An AI verdict based only on text cannot rule out an advertisement
        // contained in unexamined media, even when text signals are positive.
        if (route?.mediaUnanalyzed) {
          const updated = await finishLeadAnalysisClaim(
            this.prisma,
            claim,
            'NEEDS_MEDIA_ANALYSIS',
          );
          if (!updated) return false;
          continue;
        }
        if (selectedObservationId) {
          await finishLeadAnalysisClaim(this.prisma, claim, 'NEEDS_REVIEW');
          continue;
        }
        const aiCategories = await this.prisma.aiCategoryConfig.findMany({
          where: {
            workspaceId: work.workspaceId,
            category: {
              in: ['LEAD_AD_CLASSIFICATION', 'LEAD_CONTACT_EXTRACTION'],
            },
            automaticEnabled: true,
          },
          select: { category: true },
        });
        if (new Set(aiCategories.map((item) => item.category)).size < 2) {
          // Preserve a recoverable receipt while automatic processing is
          // disabled; a later authorized wake may replay it, not re-dispatch it.
          if (claim.durableRecovery) {
            await finishLeadAnalysisClaim(
              this.prisma,
              claim,
              'UNKNOWN',
              'AI_AUTOMATIC_DISABLED',
            );
            return false;
          }
          await finishLeadAnalysisClaim(this.prisma, claim, 'NEEDS_REVIEW');
          continue;
        }
        aiAttempted = true;
        const result = await analysis.analyzeAutomatically(
          work.userId,
          [claim.observationId],
          claim,
        );
        const status = result.unknown
          ? 'UNKNOWN'
          : result.failed
            ? 'FAILED'
            : 'COMPLETED';
        if (
          status === 'COMPLETED' &&
          route &&
          ['LIKELY_AD', 'LIKELY_VP'].includes(route.decision)
        )
          await persistLeadPromotion(this.prisma, policy, claim);
        const updated = await finishLeadAnalysisClaim(
          this.prisma,
          claim,
          status,
          result.failures?.[0]?.code ?? null,
        );
        if (!updated) return false;
        if (leadSourceFailureStopsDrain(result.failures?.[0]?.code)) {
          if (leadSourceFailureDisablesSource(result.failures?.[0]?.code))
            await this.stopSource(work, claim.bindingRevision);
          return false;
        }
      } catch (error) {
        // Preserve uncertainty after a possible dispatch; pre-dispatch failures are safe to retry explicitly.
        const code =
          error instanceof Error ? error.message : 'LEAD_EXECUTION_UNCERTAIN';
        const updated = await finishLeadAnalysisClaim(
          this.prisma,
          claim,
          aiAttempted ? 'UNKNOWN' : 'FAILED',
          /^[A-Z_]{1,100}$/.test(code) ? code : 'LEAD_EXECUTION_UNCERTAIN',
        );
        if (!updated) {
          if (!selectedObservationId) this.wake(work);
          return false;
        }
        if (
          error instanceof ForbiddenException ||
          leadSourceFailureStopsDrain(code)
        ) {
          if (!selectedObservationId && leadSourceFailureDisablesSource(code))
            await this.stopSource(work, claim.bindingRevision);
          return false;
        }
      }
    }
    return true;
  }
}
