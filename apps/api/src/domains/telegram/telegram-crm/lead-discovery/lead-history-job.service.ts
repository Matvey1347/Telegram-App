import { ConflictException, Injectable } from '@nestjs/common';
import type { TelegramLeadHistoryJob } from '@prisma/client';
import { Prisma } from '@prisma/client';
import type {
  LeadHistoryJob,
  LeadPipelineProgress,
} from '@telegram-system/shared';
import { PrismaService } from '../../../../prisma/prisma.service';
import { TelegramLeadPolicy } from './lead-policy.service';
import { loadLeadHistoryBinding } from './lead-history-binding';
import {
  HISTORY_RECOVERY_STATES,
  publicLeadHistoryStatus,
} from './lead-history-status';
import { TelegramCrmRuntimeManager } from '../telegram-crm-runtime-manager.service';

export function historyJobView(job: TelegramLeadHistoryJob): LeadHistoryJob {
  const status = publicLeadHistoryStatus(job.status);
  return {
    sourceId: job.sourceId,
    generationId: job.generationId ?? null,
    phase: 'HISTORY_COLLECTION_ONLY' as const,
    status: (['RUNNING', 'PAUSING', 'PAUSED', 'COMPLETED', 'FAILED'].includes(
      status,
    )
      ? status
      : 'FAILED') as LeadHistoryJob['status'],
    cutoffAt: job.cutoffAt.toISOString(),
    pages: job.pages,
    received: job.received,
    coverage: job.hasGaps ? 'GAPPED' : 'UNPROVEN',
    lastErrorCode: job.lastErrorCode,
    startedAt: job.startedAt.toISOString(),
    completedAt: job.completedAt?.toISOString() ?? null,
  };
}

@Injectable()
export class TelegramLeadHistoryJobService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: TelegramLeadPolicy,
    private readonly runtime: TelegramCrmRuntimeManager,
  ) {}

  async status(userId: string, sourceId: string) {
    const source = await this.policy.source(userId, sourceId, 'view');
    const job = await this.prisma.telegramLeadHistoryJob.findUnique({
      where: {
        sourceId_workspaceId: { sourceId, workspaceId: source.workspaceId },
      },
    });
    return job ? historyJobView(job) : null;
  }

  async progress(
    userId: string,
    sourceId: string,
  ): Promise<LeadPipelineProgress> {
    const source = await this.policy.source(userId, sourceId, 'view');
    const where = { workspaceId: source.workspaceId, sourceId };
    const [job, config, counts, admitted, caps] = await Promise.all([
      this.prisma.telegramLeadHistoryJob.findUnique({
        where: { sourceId_workspaceId: where },
      }),
      this.prisma.telegramLeadAutoConfig.findUnique({
        where: { sourceId_workspaceId: where },
        select: { enabled: true, reconcileNeeded: true },
      }),
      this.prisma.$queryRaw<
        Array<{ status: string; count: bigint }>
      >(Prisma.sql`
        SELECT q.status, count(*)::bigint AS count
        FROM "TelegramLeadAnalysisQueue" q
        JOIN "TelegramLeadObservation" o ON o.id=q."observationId"
          AND o."workspaceId"=q."workspaceId" AND o."sourceId"=q."sourceId"
          AND o."contentHash"=q."contentHash"
        JOIN "TelegramLeadSource" s ON s.id=q."sourceId" AND s."workspaceId"=q."workspaceId"
          AND s."bindingRevision"=q."bindingRevision" AND s."monitoringActorUserId"=q."actorUserId"
        WHERE q."workspaceId"=${source.workspaceId} AND q."sourceId"=${sourceId}
          AND q.status<>'SUPERSEDED'
        GROUP BY q.status`),
      this.prisma.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
        SELECT count(*)::bigint AS count FROM "AiOperation" a
        JOIN "TelegramLeadObservation" o ON o.id=a."businessObjectId" AND o."workspaceId"=a."workspaceId"
        WHERE a."workspaceId"=${source.workspaceId} AND o."sourceId"=${sourceId}
          AND a.mode='AUTOMATIC' AND a.status='RUNNING'
          AND a.category IN ('LEAD_AD_CLASSIFICATION', 'LEAD_CONTACT_EXTRACTION')`),
      this.policy.configuration(userId),
    ]);
    const analysis: LeadPipelineProgress['analysis'] = {
      waiting: 0,
      running: 0,
      completed: 0,
      needsMetadata: 0,
      needsMediaAnalysis: 0,
      failed: 0,
      unknown: 0,
      other: 0,
    };
    const keys: Record<string, keyof typeof analysis> = {
      WAIT_AUTH_RECHECK: 'waiting',
      RUNNING: 'running',
      COMPLETED: 'completed',
      NEEDS_METADATA: 'needsMetadata',
      NEEDS_MEDIA_ANALYSIS: 'needsMediaAnalysis',
      FAILED: 'failed',
      UNKNOWN: 'unknown',
    };
    for (const row of counts)
      analysis[keys[row.status] ?? 'other'] += Number(row.count);
    const collecting = Boolean(
      job && HISTORY_RECOVERY_STATES.includes(job.status),
    );
    let currentBinding: string | null = null;
    if (
      caps.enabled &&
      caps.canManage &&
      caps.canAnalyze &&
      source.monitoringActorUserId === userId &&
      source.monitoringState === 'ACTIVE' &&
      source.accountId &&
      source.channelId &&
      this.policy.granted(source, 'ingest') &&
      this.policy.granted(source, 'ai') &&
      this.runtime.liveAccountIds(source.workspaceId).includes(source.accountId)
    ) {
      try {
        currentBinding = await loadLeadHistoryBinding(this.prisma, source);
      } catch (error) {
        if (!(error instanceof ConflictException)) throw error;
      }
    }
    const available = currentBinding !== null;
    const matches = available && job?.bindingKey === currentBinding;
    const restartRequired = Boolean(
      job && ['PAUSED', 'FAILED'].includes(job.status) && available && !matches,
    );
    const controls: NonNullable<LeadPipelineProgress['controls']> = {
      canStart:
        available &&
        !collecting &&
        (!job ||
          ['COMPLETED', 'FAILED'].includes(job.status) ||
          restartRequired),
      canPause:
        caps.enabled &&
        caps.canManage &&
        (collecting || Boolean(config?.enabled)),
      canResume:
        available &&
        !collecting &&
        Boolean(
          job &&
          (job.status === 'COMPLETED'
            ? !config?.enabled
            : ['PAUSED', 'FAILED'].includes(job.status) && matches),
        ),
      restartRequired,
    };
    return {
      collection: job ? historyJobView(job) : null,
      controls,
      analysisEnabled: config?.enabled ?? false,
      reconciliationPending: config?.reconcileNeeded ?? false,
      admittedAiOperations: Number(admitted[0]?.count ?? 0),
      analysis,
    };
  }
}
