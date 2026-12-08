import {
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
  Optional,
} from '@nestjs/common';
import { ContextIdFactory, ModuleRef } from '@nestjs/core';
import type { Prisma, TelegramCrmScheduleSyncTarget } from '@prisma/client';
import { getTelegramFloodWaitSeconds } from '@api/telegram/shared/mtproto/telegram-session-errors';
import {
  crmRuntimeEnabled,
  isLocalTelegramBotRuntime,
} from '../../../config/deployment-config';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramImportDueWorker } from '../telegram-channels/telegram-import-due-worker';
import { TelegramCrmManualInitialSyncWorker } from './telegram-crm-manual-initial-sync.worker';
import { TelegramCrmRuntimeManager } from './telegram-crm-runtime-manager.service';
import { crmRuntimeAccountSelect } from './telegram-crm-account-session.service';
import { crmRuntimeSessionKey } from './telegram-crm-runtime.policy';
import { TelegramCrmMessageBatchWriter } from './telegram-crm-message-batch-writer.service';
import { TelegramCrmEventHub } from './telegram-crm-event-hub.service';
import {
  crmScheduleConversationSelect,
  readCrmScheduledMessageIds,
  sameCrmScheduledIds,
  type CrmScheduleConversation,
} from './telegram-crm-schedule-sync-observation';
import {
  assertCrmScheduleSyncClaim,
  claimCrmScheduleSyncAccount,
  finishCrmScheduleSyncBatch,
  CrmScheduleSyncClaimLost,
  nextCrmScheduleSyncDue,
  type CrmScheduleSyncClaim,
} from './telegram-crm-schedule-sync-operation.store';

const pageSize = 12;
type TargetOutcome = {
  status: 'SUCCESS' | 'FAILED' | 'STALE';
  scheduledCount?: number;
  updated?: boolean;
  errorCode?: string;
};

@Injectable()
export class TelegramCrmScheduleSyncWorker
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(TelegramCrmScheduleSyncWorker.name);
  private stopped = false;
  private readonly due = new TelegramImportDueWorker(
    () => this.processNext(),
    () => nextCrmScheduleSyncDue(this.prisma),
    () => this.logger.warn('CRM_SCHEDULE_SYNC_QUEUE_UNAVAILABLE'),
  );
  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
    private readonly runtime: TelegramCrmRuntimeManager,
    private readonly messages: TelegramCrmMessageBatchWriter,
    private readonly events: TelegramCrmEventHub,
    @Optional() private readonly initial?: TelegramCrmManualInitialSyncWorker,
  ) {}
  canRun() {
    return !isLocalTelegramBotRuntime() && crmRuntimeEnabled();
  }
  onApplicationBootstrap() {
    if (this.canRun()) this.due.start();
  }
  onApplicationShutdown() {
    this.stopped = true;
    this.due.stop();
  }
  wake() {
    if (this.canRun()) this.due.wake();
  }
  async processNext() {
    if (this.stopped || !this.canRun()) return false;
    const claim = await claimCrmScheduleSyncAccount(this.prisma);
    if (!claim) return false;
    const abort = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    try {
      if (claim.attempts > 3) {
        await this.recordFailure(
          claim,
          new Error('CRM_SCHEDULE_SYNC_ATTEMPT_LIMIT'),
          true,
        );
        return true;
      }
      if (await this.deferCooldown(claim)) return true;
      await Promise.race([
        this.execute(claim, abort.signal),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            abort.abort();
            reject(new Error('CRM_SCHEDULE_SYNC_TIMEOUT'));
          }, 90000);
          timer.unref?.();
        }),
      ]);
    } catch (error) {
      if (!(error instanceof CrmScheduleSyncClaimLost))
        await this.recordFailure(claim, error);
    } finally {
      if (timer) clearTimeout(timer);
    }
    return true;
  }

  private async execute(claim: CrmScheduleSyncClaim, signal: AbortSignal) {
    const contextId = ContextIdFactory.create();
    this.moduleRef.registerRequestByContextId(
      {
        headers: { 'x-workspace-id': claim.workspaceId },
        user: { sub: claim.actorUserId },
      },
      contextId,
    );
    const auth = await this.moduleRef.resolve(
      WorkspaceAuthorizationService,
      contextId,
      { strict: false },
    );
    const assert = async (tx: Prisma.TransactionClient) => {
      if (signal.aborted || this.stopped) throw new CrmScheduleSyncClaimLost();
      const access = await auth.requireInTransaction(
        tx,
        claim.actorUserId,
        claim.workspaceId,
        ['adSales.crm.editAny'],
      );
      if (
        claim.initialActorMemberId &&
        claim.initialActorMemberId !== access.memberId
      )
        throw new ConflictException('CRM_INITIAL_SYNC_ACTOR_CHANGED');
      const now = await assertCrmScheduleSyncClaim(tx, claim);
      const locked = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM "TelegramUserAccountIntegration" WHERE id=${claim.accountId} AND "workspaceId"=${claim.workspaceId} FOR SHARE`;
      const account = locked.length
        ? await tx.telegramUserAccountIntegration.findFirst({
            where: { id: claim.accountId, workspaceId: claim.workspaceId },
            select: crmRuntimeAccountSelect,
          })
        : null;
      if (!account || crmRuntimeSessionKey(account) !== claim.bindingKey)
        throw new ConflictException('CRM_SYNC_ACCOUNT_CHANGED');
      if (signal.aborted || this.stopped) throw new CrmScheduleSyncClaimLost();
      return now;
    };
    if (claim.initialPhase && claim.initialPhase !== 'COMPLETE') {
      if (!this.initial)
        throw new ConflictException('CRM_INITIAL_SYNC_WORKER_UNAVAILABLE');
      await this.initial.run(claim, assert);
      return;
    }
    const targets = await this.prisma.$transaction(async (tx) => {
      await assert(tx);
      return tx.telegramCrmScheduleSyncTarget.findMany({
        where: { accountStageId: claim.id, status: 'PENDING' },
        orderBy: { conversationId: 'asc' },
        take: pageSize,
      });
    });
    const rows = await this.prisma.telegramCrmConversation.findMany({
      where: {
        workspaceId: claim.workspaceId,
        mtprotoAccountId: claim.accountId,
        id: { in: targets.map((target) => target.conversationId) },
      },
      select: crmScheduleConversationSelect,
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    const changed = new Map<string, string | null>();
    let unlinked = false;
    try {
      if (targets.length)
        await this.runtime.withAccountHandle(
          claim.workspaceId,
          claim.accountId,
          'sync',
          async (handle) => {
            for (const target of targets) {
              await this.prisma.$transaction(assert);
              const row = byId.get(target.conversationId);
              if (!row || row.peer.telegramUserId !== target.telegramUserId) {
                await this.project(claim, target, assert, {
                  status: 'STALE',
                  errorCode: 'CRM_SCHEDULE_CONVERSATION_CHANGED',
                });
                continue;
              }
              let ids: number[];
              try {
                ids = await readCrmScheduledMessageIds(handle, row);
              } catch (error) {
                if (getTelegramFloodWaitSeconds(error)) throw error;
                await this.project(claim, target, assert, {
                  status: 'FAILED',
                  errorCode: 'CRM_SCHEDULE_READ_FAILED',
                });
                continue;
              }
              const updated = await this.project(
                claim,
                target,
                assert,
                { status: 'SUCCESS', scheduledCount: ids.length },
                row,
                ids,
              );
              if (updated) {
                if (row.contactId)
                  changed.set(
                    row.contactId,
                    row.contact?.ownerMemberId ?? null,
                  );
                else unlinked = true;
              }
            }
          },
          claim.bindingKey,
        );
      await this.prisma.$transaction(async (tx) => {
        await assert(tx);
        await finishCrmScheduleSyncBatch(tx, claim);
      });
    } finally {
      // Publish only committed observation changes. Recovery re-reads the durable receipts.
      if (changed.size)
        this.messages.invalidateContactReadCache(claim.workspaceId);
      if (unlinked)
        this.events.emit({
          type: 'folders.updated',
          workspaceId: claim.workspaceId,
          ownerMemberId: null,
          occurredAt: new Date().toISOString(),
        });
      for (const [contactId, ownerMemberId] of changed)
        this.events.emit({
          type: 'contact.updated',
          workspaceId: claim.workspaceId,
          contactId,
          ownerMemberId,
          occurredAt: new Date().toISOString(),
          salesScheduleChanged: true,
        });
    }
  }

  private async project(
    claim: CrmScheduleSyncClaim,
    target: TelegramCrmScheduleSyncTarget,
    assert: (tx: Prisma.TransactionClient) => Promise<Date>,
    outcome: TargetOutcome,
    row?: CrmScheduleConversation,
    ids?: number[],
  ) {
    return this.prisma.$transaction(async (tx) => {
      const now = await assert(tx);
      if (row && ids) {
        const where = {
          id: row.id,
          workspaceId: claim.workspaceId,
          mtprotoAccountId: claim.accountId,
          scheduledTelegramRevision: row.scheduledTelegramRevision,
          peer: { telegramUserId: target.telegramUserId },
        };
        // The same-revision CAS protects newer live schedule events even when the old and new IDs coincide.
        const locked = await tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM "TelegramCrmConversation" WHERE id=${row.id} AND "workspaceId"=${claim.workspaceId} AND "mtprotoAccountId"=${claim.accountId} AND "scheduledTelegramRevision"=${row.scheduledTelegramRevision} FOR NO KEY UPDATE`;
        const current = locked.length
          ? await tx.telegramCrmConversation.findFirst({
              where,
              select: { scheduledTelegramMessageIds: true },
            })
          : null;
        if (!current)
          outcome = {
            status: 'STALE',
            errorCode: 'CRM_SCHEDULE_CONVERSATION_CHANGED',
          };
        else if (
          !sameCrmScheduledIds(ids, current.scheduledTelegramMessageIds)
        ) {
          const result = await tx.telegramCrmConversation.updateMany({
            where,
            data: {
              scheduledTelegramMessageIds: ids,
              scheduledTelegramRevision: { increment: 1 },
            },
          });
          outcome =
            result.count === 1
              ? { ...outcome, updated: true }
              : {
                  status: 'STALE',
                  errorCode: 'CRM_SCHEDULE_CONVERSATION_CHANGED',
                };
        }
      }
      const saved = await tx.telegramCrmScheduleSyncTarget.updateMany({
        where: { id: target.id, accountStageId: claim.id, status: 'PENDING' },
        data: { ...outcome, checkedAt: now },
      });
      if (saved.count !== 1) throw new CrmScheduleSyncClaimLost();
      return Boolean(outcome.updated);
    });
  }

  private async deferCooldown(claim: CrmScheduleSyncClaim) {
    return this.prisma.$transaction(async (tx) => {
      const now = await assertCrmScheduleSyncClaim(tx, claim);
      const account = await tx.telegramUserAccountIntegration.findFirst({
        where: { workspaceId: claim.workspaceId, id: claim.accountId },
        select: { manualSyncRetryAfter: true },
      });
      if (!account?.manualSyncRetryAfter || account.manualSyncRetryAfter <= now)
        return false;
      await tx.telegramCrmScheduleSyncAccount.update({
        where: { id: claim.id },
        data: {
          status: 'PENDING',
          claimToken: null,
          dueAt: account.manualSyncRetryAfter,
          attempts: { decrement: 1 },
          updatedAt: now,
        },
      });
      return true;
    });
  }

  private async recordFailure(
    claim: CrmScheduleSyncClaim,
    error: unknown,
    exhausted = false,
  ) {
    const flood = getTelegramFloodWaitSeconds(error);
    const status = error instanceof HttpException ? error.getStatus() : null;
    const message = error instanceof Error ? error.message : '';
    const permanent =
      exhausted ||
      status === 403 ||
      status === 404 ||
      [
        'CRM_SYNC_ACCOUNT_CHANGED',
        'CRM_SYNC_ACCOUNT_UNAVAILABLE',
        'CRM_SYNC_SENDER_UNVERIFIED',
        'CRM_INITIAL_SYNC_ACTOR_CHANGED',
        'CRM_INITIAL_SYNC_DIALOG_LIMIT',
      ].includes(message);
    const ownerUnavailable =
      message.includes('runtime is active in another application instance') ||
      [
        'CRM_SYNC_RUNTIME_SESSION_CHANGED',
        'CRM_SYNC_RUNTIME_HANDLE_UNAVAILABLE',
      ].includes(message);
    await this.prisma
      .$transaction(async (tx) => {
        const now = await assertCrmScheduleSyncClaim(tx, claim);
        const waitForOwner =
          ownerUnavailable && +now - +claim.acceptedAt < 24 * 60 * 60_000;
        const retry =
          waitForOwner ||
          (!permanent && claim.attempts < 3 && (!flood || flood <= 7 * 86400));
        const dueAt = new Date(
          +now +
            (waitForOwner
              ? 60000
              : flood
                ? Math.min(flood, 7 * 86400) * 1000
                : 1000 * 2 ** claim.attempts),
        );
        if (flood)
          await tx.telegramUserAccountIntegration.updateMany({
            where: {
              workspaceId: claim.workspaceId,
              id: claim.accountId,
              OR: [
                { manualSyncRetryAfter: null },
                { manualSyncRetryAfter: { lt: dueAt } },
              ],
            },
            data: { manualSyncRetryAfter: dueAt },
          });
        const errorCode = waitForOwner
          ? 'CRM_SCHEDULE_SYNC_OWNER_UNAVAILABLE'
          : flood
            ? 'CRM_SCHEDULE_SYNC_FLOOD_WAIT'
            : 'CRM_SCHEDULE_SYNC_FAILED';
        let failedHistory = 0;
        if (!retry) {
          failedHistory = (
            await tx.telegramCrmInitialSyncTarget.updateMany({
              where: { accountStageId: claim.id, status: 'PENDING' },
              data: { status: 'FAILED', errorCode, checkedAt: now },
            })
          ).count;
          await tx.telegramCrmScheduleSyncTarget.updateMany({
            where: { accountStageId: claim.id, status: 'PENDING' },
            data: { status: 'FAILED', errorCode, checkedAt: now },
          });
        }
        const succeeded = await tx.telegramCrmScheduleSyncTarget.count({
          where: { accountStageId: claim.id, status: 'SUCCESS' },
        });
        const current =
          await tx.telegramCrmScheduleSyncAccount.findUniqueOrThrow({
            where: { id: claim.id },
            select: { importedConversations: true, importedMessages: true },
          });
        await tx.telegramCrmScheduleSyncAccount.update({
          where: { id: claim.id },
          data: {
            status: retry
              ? 'PENDING'
              : succeeded ||
                  current.importedConversations ||
                  current.importedMessages
                ? 'PARTIAL'
                : 'FAILED',
            ...(failedHistory && {
              historyFailures: { increment: failedHistory },
            }),
            claimToken: null,
            dueAt: retry ? dueAt : null,
            updatedAt: now,
            errorCode,
            ...(waitForOwner && { attempts: { decrement: 1 } }),
          },
        });
      })
      .catch((error) => {
        if (!(error instanceof CrmScheduleSyncClaimLost)) throw error;
      });
  }
}
