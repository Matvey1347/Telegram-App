import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  type TelegramLeadRefreshStage,
  type TelegramLeadRefreshOperation,
} from '@prisma/client';
import type {
  LeadRefreshOperation,
  LeadRefreshCommand,
} from '@telegram-system/shared';
import { PrismaService } from '../../../../prisma/prisma.service';
import { acquirePostgresTransactionLock } from '../../../../prisma/postgres-advisory-lock';
import {
  readTelegramImportClock,
  validateTelegramImportCommand,
} from '../../telegram-channels/telegram-import-operation-time';
import { wakeAfterDurableAdmission } from '../../../../common/wake-after-durable-admission';
import { TelegramLeadPolicy } from './lead-policy.service';
import {
  leadHistoryBindingAccountSelect,
  leadHistoryBindingKey,
} from './lead-history-binding';
import { TelegramLeadRefreshWorker } from './lead-refresh-operation.worker';

const pending = ['PENDING', 'RUNNING'] as const;
const stageSelect = {
  sourceId: true,
  sourceTitle: true,
  status: true,
  pages: true,
  received: true,
  truncated: true,
  errorCode: true,
  updatedAt: true,
} as const;

const summaryStageSelect = {
  status: true,
  pages: true,
  updatedAt: true,
} as const;

function summarizeReceipt(
  row: TelegramLeadRefreshOperation,
  stages: Pick<TelegramLeadRefreshStage, keyof typeof summaryStageSelect>[],
): LeadRefreshOperation {
  const active = stages.filter(
    (s) => s.status === 'PENDING' || s.status === 'RUNNING',
  );
  const updated = stages.filter((s) => s.status === 'SUCCESS').length;
  const failed = stages.filter((s) => s.status === 'FAILED').length;
  const skipped = stages.filter((s) => s.status === 'SKIPPED').length;
  const cancelled = stages.filter((s) => s.status === 'CANCELLED').length;
  return {
    id: row.id,
    clientCommandId: row.clientCommandId,
    sourceId: row.sourceId,
    acceptedAt: row.acceptedAt.toISOString(),
    status: active.length
      ? active.some((s) => s.status === 'RUNNING')
        ? 'RUNNING'
        : 'PENDING'
      : failed || cancelled
        ? updated || stages.some((stage) => stage.pages > 0)
          ? 'PARTIAL'
          : failed
            ? 'FAILED'
            : 'CANCELLED'
        : 'SUCCESS',
    total: stages.length,
    updated,
    failed,
    skipped,
    cancelled,
    canCancel: active.length > 0,
    updatedAt: new Date(
      Math.max(+row.acceptedAt, ...stages.map((s) => +s.updatedAt)),
    ).toISOString(),
  };
}

function receipt(
  row: TelegramLeadRefreshOperation,
  stages: Pick<TelegramLeadRefreshStage, keyof typeof stageSelect>[],
) {
  return {
    ...summarizeReceipt(row, stages),
    stages: stages.map(({ updatedAt, ...stage }) => ({
      ...stage,
      updatedAt: updatedAt.toISOString(),
    })),
  };
}

@Injectable()
export class TelegramLeadRefreshOperations {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: TelegramLeadPolicy,
    private readonly worker: TelegramLeadRefreshWorker,
  ) {}
  private async scope(actorUserId: string) {
    const { workspaceId } = await this.policy.access(actorUserId, 'manage');
    return { workspaceId, actorUserId };
  }
  async admit(actorUserId: string, command: LeadRefreshCommand) {
    const scope = await this.scope(actorUserId);
    const sourceId = command.sourceId ?? null;
    const key = {
      ...scope,
      clientCommandId: command.clientCommandId.toLowerCase(),
    };
    return wakeAfterDurableAdmission(
      async () => {
        try {
          return await this.prisma.$transaction(
            async (tx) => {
              await acquirePostgresTransactionLock(
                tx,
                `lead-refresh:${scope.workspaceId}`,
              );
              await this.policy.assertControlInTransaction(
                tx,
                actorUserId,
                scope.workspaceId,
                false,
              );
              const existing = await tx.telegramLeadRefreshOperation.findUnique(
                {
                  where: { workspaceId_actorUserId_clientCommandId: key },
                  include: {
                    stages: {
                      select: stageSelect,
                      orderBy: { sourceId: 'asc' },
                    },
                  },
                },
              );
              if (existing) {
                if (existing.sourceId !== sourceId)
                  throw new ConflictException('LEAD_REFRESH_COMMAND_CONFLICT');
                return receipt(existing, existing.stages);
              }
              const now = await readTelegramImportClock(tx);
              validateTelegramImportCommand(
                key.clientCommandId,
                now,
                'LEAD_REFRESH',
              );
              if (!this.worker.canRun())
                throw new ConflictException('LEAD_REFRESH_RUNTIME_UNAVAILABLE');
              const allowedSources = this.worker.allowedSources();
              if (
                sourceId &&
                allowedSources &&
                !allowedSources.includes(sourceId)
              )
                throw new ConflictException('LEAD_REFRESH_SOURCE_UNAVAILABLE');

              const activeCount = await tx.telegramLeadRefreshOperation.count({
                where: {
                  ...scope,
                  stages: { some: { status: { in: [...pending] } } },
                },
              });
              if (activeCount >= 20)
                throw new ConflictException('LEAD_REFRESH_ACTIVE_LIMIT');
              const sources = await tx.telegramLeadSource.findMany({
                where: {
                  workspaceId: scope.workspaceId,
                  ...(sourceId && { id: sourceId }),
                },
                include: {
                  account: {
                    select: {
                      ...leadHistoryBindingAccountSelect,
                      manualSyncRetryAfter: true,
                    },
                  },
                },
                orderBy: { id: 'asc' },
                take: 1001,
              });
              if (sourceId && !sources.length)
                throw new NotFoundException('LEAD_SOURCE_NOT_FOUND');
              if (sources.length > 1000)
                throw new BadRequestException('LEAD_REFRESH_SOURCE_LIMIT');
              const expired = await tx.telegramLeadRefreshOperation.findMany({
                where: {
                  ...scope,
                  acceptedAt: { lt: new Date(+now - 30 * 86400_000) },
                  stages: { none: { status: { in: [...pending] } } },
                },
                select: { id: true },
                take: 100,
                orderBy: { acceptedAt: 'asc' },
              });
              if (expired.length)
                await tx.telegramLeadRefreshOperation.deleteMany({
                  where: { id: { in: expired.map((r) => r.id) } },
                });
              const stages = sources.map((source) => {
                const common = {
                  sourceId: source.id,
                  sourceTitle: source.title,
                  accountId: source.accountId,
                  updatedAt: now,
                };
                if (
                  (allowedSources && !allowedSources.includes(source.id)) ||
                  !source.accountId ||
                  !source.channelId ||
                  source.monitoringState === 'DISABLED'
                )
                  return { ...common, status: 'SKIPPED' as const };
                try {
                  this.policy.assertProcessing(source, 'ingest', false);
                  if (!source.account) throw new Error();
                  const bindingKey = leadHistoryBindingKey(
                    source,
                    source.account,
                  );
                  return {
                    ...common,
                    bindingKey,
                    status: 'PENDING' as const,
                    dueAt: new Date(
                      Math.max(
                        +now,
                        +(source.account.manualSyncRetryAfter ?? now),
                      ),
                    ),
                  };
                } catch {
                  return {
                    ...common,
                    status: 'FAILED' as const,
                    errorCode: 'LEAD_REFRESH_SOURCE_UNAVAILABLE',
                  };
                }
              });
              const row = await tx.telegramLeadRefreshOperation.create({
                data: {
                  ...key,
                  sourceId,
                  acceptedAt: now,
                  stages: { createMany: { data: stages } },
                },
                include: {
                  stages: { select: stageSelect, orderBy: { sourceId: 'asc' } },
                },
              });
              return receipt(row, row.stages);
            },
            { timeout: 10000 },
          );
        } catch (error) {
          if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === 'P2002'
          )
            throw new ConflictException('LEAD_REFRESH_SOURCE_BUSY');
          throw error;
        }
      },
      () => this.worker.wake(),
    );
  }
  async list(actorUserId: string) {
    const scope = await this.scope(actorUserId);
    const options = {
      orderBy: { acceptedAt: 'desc' as const },
      include: { stages: { select: summaryStageSelect } },
    };
    const active = await this.prisma.telegramLeadRefreshOperation.findMany({
      ...options,
      where: { ...scope, stages: { some: { status: { in: [...pending] } } } },
      take: 20,
    });
    const history =
      active.length < 20
        ? await this.prisma.telegramLeadRefreshOperation.findMany({
            ...options,
            where: {
              ...scope,
              id: { notIn: active.map((row) => row.id) },
              stages: { none: { status: { in: [...pending] } } },
            },
            take: 20 - active.length,
          })
        : [];
    return [...active, ...history].map((row) =>
      summarizeReceipt(row, row.stages),
    );
  }
  async detail(actorUserId: string, id: string) {
    const scope = await this.scope(actorUserId);
    const row = await this.prisma.telegramLeadRefreshOperation.findFirst({
      where: { ...scope, id },
      include: {
        stages: { select: stageSelect, orderBy: { sourceId: 'asc' } },
      },
    });
    if (!row) throw new NotFoundException('LEAD_REFRESH_NOT_FOUND');
    return receipt(row, row.stages);
  }
  async cancel(actorUserId: string, id: string) {
    const scope = await this.scope(actorUserId);
    await this.prisma.$transaction(async (tx) => {
      await this.policy.assertControlInTransaction(
        tx,
        actorUserId,
        scope.workspaceId,
        false,
      );
      const row = await tx.telegramLeadRefreshOperation.findFirst({
        where: { id, ...scope },
        select: { id: true },
      });
      if (!row) throw new NotFoundException('LEAD_REFRESH_NOT_FOUND');
      await tx.telegramLeadRefreshStage.updateMany({
        where: { operationId: id, status: { in: [...pending] } },
        data: {
          status: 'CANCELLED',
          claimToken: null,
          dueAt: null,
          updatedAt: await readTelegramImportClock(tx),
        },
      });
    });
    this.worker.wake();
    return this.detail(actorUserId, id);
  }
}
