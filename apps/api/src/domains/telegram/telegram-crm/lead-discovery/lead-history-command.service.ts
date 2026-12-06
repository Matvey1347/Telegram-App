import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  type TelegramLeadHistoryCommand,
  type TelegramLeadHistoryJob,
} from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import type {
  LeadHistoryCommandInput,
  LeadHistoryCommandReceipt,
} from '@telegram-system/shared';
import { PrismaService } from '../../../../prisma/prisma.service';
import { acquirePostgresTransactionLock } from '../../../../prisma/postgres-advisory-lock';
import { TelegramLeadPolicy } from './lead-policy.service';
import { TelegramLeadReconciliationService } from './lead-reconciliation.service';
import { TelegramLeadHistoryWorker } from './lead-history-worker.service';
import { TelegramLeadAnalysisExecutor } from './lead-analysis-executor.service';
import { TelegramCrmRuntimeManager } from '../telegram-crm-runtime-manager.service';
import { historyJobView } from './lead-history-job.service';
import {
  HISTORY_RUNNING,
  HISTORY_PAUSING,
  HISTORY_RECOVERY_STATES,
} from './lead-history-status';
import {
  assertLeadHistoryBinding,
  loadLeadHistoryBinding,
} from './lead-history-binding';
import {
  leadTransportMatches,
  leadTransportSnapshot,
} from './lead-transport-snapshot';
import { recoverDurableLeadClaims } from './lead-analysis-claim';

type Scope = { workspaceId: string; sourceId: string; actorUserId: string };

function requestHash(sourceId: string, input: LeadHistoryCommandInput) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        'lead-history-command-v1',
        sourceId,
        input.kind,
        input.expectedGenerationId,
      ]),
    )
    .digest('hex');
}
function receiptView(
  row: TelegramLeadHistoryCommand,
): LeadHistoryCommandReceipt {
  const receipt = row.response as unknown as LeadHistoryCommandReceipt;
  if (
    !receipt ||
    receipt.id !== row.id ||
    receipt.sourceId !== row.sourceId ||
    typeof receipt.clientCommandId !== 'string' ||
    receipt.clientCommandId.toLowerCase() !==
      row.clientCommandId.toLowerCase() ||
    receipt.kind !== row.kind ||
    receipt.generationId !== row.generationId
  )
    throw new ConflictException('LEAD_HISTORY_RECEIPT_CORRUPT');
  return receipt;
}
function existingReceipt(
  row: TelegramLeadHistoryCommand,
  scope: Scope,
  hash: string,
) {
  if (row.sourceId !== scope.sourceId || row.requestHash !== hash)
    throw new ConflictException('LEAD_HISTORY_COMMAND_ID_REUSED');
  return receiptView(row);
}
function receiptKey(scope: Scope, clientCommandId: string) {
  return {
    workspaceId_actorUserId_clientCommandId: {
      workspaceId: scope.workspaceId,
      actorUserId: scope.actorUserId,
      clientCommandId,
    },
  };
}

@Injectable()
export class TelegramLeadHistoryCommandService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: TelegramLeadPolicy,
    private readonly reconciliation: TelegramLeadReconciliationService,
    private readonly worker: TelegramLeadHistoryWorker,
    private readonly executor: TelegramLeadAnalysisExecutor,
    private readonly runtime: TelegramCrmRuntimeManager,
  ) {}

  private async viewScope(userId: string, sourceId: string): Promise<Scope> {
    await this.policy.refresh(userId);
    const source = await this.policy.source(userId, sourceId, 'view');
    return { workspaceId: source.workspaceId, sourceId, actorUserId: userId };
  }

  async list(userId: string, sourceId: string) {
    const scope = await this.viewScope(userId, sourceId);
    const rows = await this.prisma.telegramLeadHistoryCommand.findMany({
      where: scope,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 20,
    });
    return rows.map(receiptView);
  }

  async receipt(userId: string, sourceId: string, clientCommandId: string) {
    const scope = await this.viewScope(userId, sourceId);
    const row = await this.prisma.telegramLeadHistoryCommand.findUnique({
      where: receiptKey(scope, clientCommandId),
    });
    if (!row || row.sourceId !== sourceId)
      throw new NotFoundException('LEAD_HISTORY_COMMAND_NOT_FOUND');
    const receipt = receiptView(row);
    await this.wakeReplay(scope, receipt);
    return receipt;
  }

  private async wakeReplay(scope: Scope, receipt: LeadHistoryCommandReceipt) {
    if (!receipt.collection) return;
    const current = await this.prisma.telegramLeadHistoryJob.findUnique({
      where: {
        sourceId_workspaceId: {
          sourceId: scope.sourceId,
          workspaceId: scope.workspaceId,
        },
      },
      select: { generationId: true, status: true },
    });
    if (!current || current.generationId !== receipt.generationId) return;
    if (HISTORY_RECOVERY_STATES.includes(current.status))
      this.worker.wake(scope.workspaceId, scope.sourceId);
    if (receipt.analysisEnabled) {
      const config = await this.prisma.telegramLeadAutoConfig.findUnique({
        where: {
          sourceId_workspaceId: {
            sourceId: scope.sourceId,
            workspaceId: scope.workspaceId,
          },
        },
        select: {
          enabled: true,
          source: { select: { monitoringActorUserId: true } },
        },
      });
      if (
        config?.enabled &&
        config.source.monitoringActorUserId === scope.actorUserId
      )
        this.executor.wake({
          userId: scope.actorUserId,
          workspaceId: scope.workspaceId,
          sourceId: scope.sourceId,
        });
    }
  }

  async admit(
    userId: string,
    sourceId: string,
    input: LeadHistoryCommandInput,
  ) {
    const scope = await this.viewScope(userId, sourceId);
    const hash = requestHash(sourceId, input);
    const key = receiptKey(scope, input.clientCommandId);
    const earlier = await this.prisma.telegramLeadHistoryCommand.findUnique({
      where: key,
    });
    if (earlier) {
      const receipt = existingReceipt(earlier, scope, hash);
      await this.wakeReplay(scope, receipt);
      return receipt;
    }

    const enabled = input.kind !== 'PAUSE';
    const authorized = await this.reconciliation.authorizeControl(
      userId,
      sourceId,
      enabled,
    );
    if (authorized.workspaceId !== scope.workspaceId)
      throw new ConflictException('LEAD_WORKSPACE_MISMATCH');
    if (enabled) {
      this.policy.assertProcessing(authorized, 'ingest', false);
      if (!authorized.accountId || !authorized.channelId)
        throw new ConflictException('LEAD_VALIDATE_SOURCE_FIRST');
      await this.policy.account(userId, authorized.accountId);
      if (
        !this.runtime
          .liveAccountIds(scope.workspaceId)
          .includes(authorized.accountId)
      )
        throw new ConflictException('LEAD_EXISTING_LIVE_ACCOUNT_REQUIRED');
    }
    const result = await this.prisma.$transaction(async (tx) => {
      // Same ordering as material ingestion: workspace admission, job, source,
      // then scoped account. No remote call or provider work in this transaction.
      await acquirePostgresTransactionLock(
        tx,
        `lead-discovery:${scope.workspaceId}`,
      );
      await acquirePostgresTransactionLock(
        tx,
        `lead-history:${scope.workspaceId}:${sourceId}`,
      );
      const replay = await tx.telegramLeadHistoryCommand.findUnique({
        where: key,
      });
      if (replay)
        return {
          receipt: existingReceipt(replay, scope, hash),
          created: false,
        };
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "TelegramLeadHistoryJob" WHERE "workspaceId"=${scope.workspaceId} AND "sourceId"=${sourceId} FOR UPDATE`,
      );
      const jobKey = {
        sourceId_workspaceId: { workspaceId: scope.workspaceId, sourceId },
      };
      const previous = await tx.telegramLeadHistoryJob.findUnique({
        where: jobKey,
      });
      if ((previous?.generationId ?? null) !== input.expectedGenerationId)
        throw new ConflictException('LEAD_HISTORY_GENERATION_CHANGED');

      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "TelegramLeadSource" WHERE "workspaceId"=${scope.workspaceId} AND id=${sourceId} FOR UPDATE`,
      );
      const current = await tx.telegramLeadSource.findFirst({
        where: { id: sourceId, workspaceId: scope.workspaceId },
      });
      if (
        !current ||
        !leadTransportMatches(current, leadTransportSnapshot(authorized))
      )
        throw new ConflictException('LEAD_HISTORY_SOURCE_CHANGED');
      if (enabled) this.policy.assertProcessing(current, 'ingest', false);
      let bindingKey: string | null = null;
      if (input.kind === 'START') {
        if (previous && HISTORY_RECOVERY_STATES.includes(previous.status))
          throw new ConflictException('LEAD_HISTORY_IN_PROGRESS');
        bindingKey = await loadLeadHistoryBinding(tx, current, true);
      } else if (input.kind === 'RESUME') {
        if (
          !previous ||
          !['PAUSED', 'FAILED', 'COMPLETED'].includes(previous.status)
        )
          throw new ConflictException('LEAD_HISTORY_COMMAND_CONFLICT');
        if (previous.status !== 'COMPLETED') {
          if (!previous.bindingKey)
            throw new ConflictException('LEAD_HISTORY_LEGACY_BINDING_UNPROVEN');
          await assertLeadHistoryBinding(
            tx,
            current,
            previous.bindingKey,
            true,
          );
        }
      }
      await this.policy.assertControlInTransaction(
        tx,
        userId,
        scope.workspaceId,
        enabled,
      );
      const clock = await tx.$queryRaw<Array<{ now: Date }>>(
        Prisma.sql`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS now`,
      );
      const now = clock[0].now;
      let job: TelegramLeadHistoryJob | null = previous;

      if (input.kind === 'START') {
        if (!bindingKey)
          throw new ConflictException('LEAD_HISTORY_LEGACY_BINDING_UNPROVEN');
        const data = {
          actorUserId: userId,
          generationId: randomUUID(),
          bindingKey,
          status: HISTORY_RUNNING,
          cutoffAt: new Date(now.getTime() - 90 * 86_400_000),
          beforeId: null,
          pages: 0,
          received: 0,
          hasGaps: false,
          lastErrorCode: null,
          leaseToken: null,
          leaseUntil: null,
          startedAt: now,
          completedAt: null,
        };
        job = await tx.telegramLeadHistoryJob.upsert({
          where: jobKey,
          create: { sourceId, workspaceId: scope.workspaceId, ...data },
          update: data,
        });
      } else if (input.kind === 'PAUSE') {
        if (previous && HISTORY_RECOVERY_STATES.includes(previous.status)) {
          const status =
            previous.leaseToken &&
            previous.leaseUntil &&
            previous.leaseUntil > now
              ? previous.bindingKey
                ? HISTORY_PAUSING
                : 'PAUSING'
              : 'PAUSED';
          job = await tx.telegramLeadHistoryJob.update({
            where: jobKey,
            data: {
              status,
              ...(status === 'PAUSED'
                ? { leaseToken: null, leaseUntil: null }
                : {}),
            },
          });
        }
      } else {
        if (previous && previous.status !== 'COMPLETED') {
          job = await tx.telegramLeadHistoryJob.update({
            where: jobKey,
            data: {
              actorUserId: userId,
              status: HISTORY_RUNNING,
              lastErrorCode: null,
              leaseToken: null,
              leaseUntil: null,
            },
          });
        }
      }
      const config = await this.reconciliation.setEnabledLocked(
        tx,
        userId,
        current,
        enabled,
      );
      if (enabled)
        await recoverDurableLeadClaims(
          tx,
          scope.workspaceId,
          sourceId,
          {
            actorUserId: userId,
            bindingRevision: current.bindingRevision,
          },
          'FAILED',
        );
      const receipt: LeadHistoryCommandReceipt = {
        id: randomUUID(),
        sourceId,
        clientCommandId: input.clientCommandId,
        kind: input.kind,
        generationId: job?.generationId ?? null,
        acceptedAt: now.toISOString(),
        collection: job ? historyJobView(job) : null,
        analysisEnabled: config?.enabled ?? false,
      };
      await tx.telegramLeadHistoryCommand.create({
        data: {
          id: receipt.id,
          ...scope,
          clientCommandId: input.clientCommandId,
          generationId: receipt.generationId,
          kind: input.kind,
          requestHash: hash,
          response: receipt,
          createdAt: now,
        },
      });
      return { receipt, created: true };
    });
    if (result.created) {
      if (result.receipt.collection)
        this.worker.wake(scope.workspaceId, sourceId);
      if (result.receipt.analysisEnabled)
        this.executor.wake({
          userId,
          workspaceId: scope.workspaceId,
          sourceId,
        });
    } else await this.wakeReplay(scope, result.receipt);
    return result.receipt;
  }
}
