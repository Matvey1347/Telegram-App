import {
  HttpException,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Subscription } from 'rxjs';
import { TelegramLeadTransportEvents } from '@api/telegram/shared/mtproto/telegram-lead-transport-events';
import { ContextIdFactory, ModuleRef } from '@nestjs/core';
import { getTelegramFloodWaitSeconds } from '@api/telegram/shared/mtproto/telegram-session-errors';
import { isLocalTelegramBotRuntime } from '../../../../config/deployment-config';
import { PrismaService } from '../../../../prisma/prisma.service';
import { TelegramImportDueWorker } from '../../telegram-channels/telegram-import-due-worker';
import { TelegramLeadTransportService } from './lead-transport.service';
import { TelegramLeadPolicy } from './lead-policy.service';
import {
  isLeadManualRecovery,
  leadRecoverySources,
} from './lead-recovery-mode';
import {
  assertLeadRefreshClaim,
  claimLeadRefreshStage,
  commitLeadRefreshPage,
  LeadRefreshClaimLost,
  nextLeadRefreshDue,
  type LeadRefreshClaim,
} from './lead-refresh-operation.store';

@Injectable()
export class TelegramLeadRefreshWorker
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(TelegramLeadRefreshWorker.name);
  private stopped = false;
  private subscription?: Subscription;
  private readonly due = new TelegramImportDueWorker(
    () => this.processNext(),
    () => nextLeadRefreshDue(this.prisma, this.allowedSources()),
    () => this.logger.warn('LEAD_REFRESH_QUEUE_UNAVAILABLE'),
  );
  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
    private readonly config: ConfigService,
    @Optional() private readonly events?: TelegramLeadTransportEvents,
  ) {}
  canRun() {
    return (
      !isLocalTelegramBotRuntime() &&
      this.config.get<string>('INTERNAL_LEAD_DISCOVERY_ENABLED') === 'true' &&
      !isLeadManualRecovery(this.config)
    );
  }
  allowedSources() {
    return leadRecoverySources(this.config);
  }
  onApplicationBootstrap() {
    if (!this.canRun()) return;
    this.subscription = this.events?.stream.subscribe((event) => {
      if (event.type === 'connected')
        void this.wakeConnectedAccount(
          event.workspaceId,
          event.accountId,
        ).catch(() => this.logger.warn('LEAD_REFRESH_RECONNECT_UNAVAILABLE'));
    });
    this.due.start();
  }
  private async wakeConnectedAccount(workspaceId: string, accountId: string) {
    await this.prisma
      .$executeRaw`UPDATE "TelegramLeadRefreshStage" stage SET "dueAt"=clock_timestamp() AT TIME ZONE 'UTC'
      FROM "TelegramLeadRefreshOperation" operation
      WHERE stage."operationId"=operation.id AND operation."workspaceId"=${workspaceId} AND stage."accountId"=${accountId}
        AND stage.status='PENDING' AND stage."errorCode"='LEAD_REFRESH_ACCOUNT_NOT_CONNECTED'
        AND stage."dueAt" > (clock_timestamp() AT TIME ZONE 'UTC')`;
    this.wake();
  }
  onApplicationShutdown() {
    this.stopped = true;
    this.subscription?.unsubscribe();
    this.due.stop();
  }
  wake() {
    if (this.canRun()) this.due.wake();
  }
  async processNext() {
    if (this.stopped || !this.canRun()) return false;
    const claim = await claimLeadRefreshStage(
      this.prisma,
      this.allowedSources(),
    );
    if (!claim) return false;
    const signal = AbortSignal.timeout(60_000);
    let timer: NodeJS.Timeout | undefined;
    try {
      if (claim.attempts > 3) {
        await this.recordFailure(
          claim,
          new Error('LEAD_REFRESH_ATTEMPT_LIMIT'),
          true,
        );
        return true;
      }
      if (await this.deferAccountCooldown(claim)) return true;
      await Promise.race([
        this.execute(claim, signal),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('LEAD_REFRESH_TIMEOUT')),
            60_000,
          );
          timer.unref?.();
        }),
      ]);
    } catch (error) {
      if (!(error instanceof LeadRefreshClaimLost))
        await this.recordFailure(claim, error);
    } finally {
      if (timer) clearTimeout(timer);
    }
    return true;
  }
  private async execute(claim: LeadRefreshClaim, signal: AbortSignal) {
    const contextId = ContextIdFactory.create();
    this.moduleRef.registerRequestByContextId(
      {
        headers: { 'x-workspace-id': claim.workspaceId },
        user: { sub: claim.actorUserId },
      },
      contextId,
    );
    const [transport, policy] = await Promise.all([
      this.moduleRef.resolve(TelegramLeadTransportService, contextId, {
        strict: false,
      }),
      this.moduleRef.resolve(TelegramLeadPolicy, contextId, { strict: false }),
    ]);
    const assert = async (tx: Parameters<typeof assertLeadRefreshClaim>[0]) => {
      if (signal.aborted || this.stopped) throw new LeadRefreshClaimLost();
      await policy.assertControlInTransaction(
        tx,
        claim.actorUserId,
        claim.workspaceId,
        false,
      );
      await assertLeadRefreshClaim(tx, claim);
      if (signal.aborted || this.stopped) throw new LeadRefreshClaimLost();
    };
    await policy.refresh(claim.actorUserId);
    const access = await policy.access(claim.actorUserId, 'manage');
    if (access.workspaceId !== claim.workspaceId)
      throw new Error('LEAD_REFRESH_WORKSPACE_CHANGED');
    await this.prisma.$transaction(assert);
    await transport.scan(claim.actorUserId, claim.sourceId, {
      limit: 50,
      beforeId: claim.beforeId ?? undefined,
      refreshPage: {
        token: claim.claimToken,
        bindingKey: claim.bindingKey,
        assertClaim: assert,
        checkpoint: async (tx, result, page) => {
          await assert(tx);
          await commitLeadRefreshPage(tx, claim, result, page);
        },
      },
    });
  }
  private async deferAccountCooldown(claim: LeadRefreshClaim) {
    return this.prisma.$transaction(async (tx) => {
      const now = await assertLeadRefreshClaim(tx, claim);
      const account = await tx.telegramUserAccountIntegration.findFirst({
        where: { id: claim.accountId, workspaceId: claim.workspaceId },
        select: { manualSyncRetryAfter: true },
      });
      if (!account?.manualSyncRetryAfter || account.manualSyncRetryAfter <= now)
        return false;
      await tx.telegramLeadRefreshStage.update({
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
    claim: LeadRefreshClaim,
    error: unknown,
    exhausted = false,
  ) {
    const flood = getTelegramFloodWaitSeconds(error);
    const status = error instanceof HttpException ? error.getStatus() : null;
    const disconnected =
      error instanceof Error &&
      error.message === 'LEAD_EXISTING_LIVE_ACCOUNT_REQUIRED';
    const permanent =
      exhausted ||
      status === 403 ||
      status === 404 ||
      (error instanceof Error &&
        [
          'LEAD_HISTORY_SOURCE_CHANGED',
          'LEAD_HISTORY_ACCOUNT_IDENTITY_UNVERIFIED',
          'LEAD_REFRESH_SOURCE_CHANGED',
        ].includes(error.message));
    await this.prisma
      .$transaction(async (tx) => {
        const now = await assertLeadRefreshClaim(tx, claim);
        const waitForOwner =
          disconnected && +now - +claim.acceptedAt < 24 * 60 * 60_000;
        const retry =
          waitForOwner ||
          (!permanent &&
            claim.attempts < 3 &&
            (flood === null || flood === undefined || flood <= 7 * 86400));
        const delay = Math.max(
          1000,
          waitForOwner
            ? 60_000
            : flood
              ? Math.min(flood, 7 * 86400) * 1000
              : 1000 * 2 ** claim.attempts,
        );
        const dueAt = new Date(+now + delay);
        await tx.telegramLeadRefreshStage.update({
          where: { id: claim.id },
          data: {
            status: retry ? 'PENDING' : 'FAILED',
            claimToken: null,
            dueAt: retry ? dueAt : null,
            updatedAt: now,
            ...(waitForOwner && { attempts: { decrement: 1 } }),
            errorCode: waitForOwner
              ? 'LEAD_REFRESH_ACCOUNT_NOT_CONNECTED'
              : flood
                ? 'LEAD_REFRESH_FLOOD_WAIT'
                : 'LEAD_REFRESH_FAILED',
          },
        });
        if (flood) {
          await tx.telegramUserAccountIntegration.updateMany({
            where: {
              id: claim.accountId,
              workspaceId: claim.workspaceId,
              OR: [
                { manualSyncRetryAfter: null },
                { manualSyncRetryAfter: { lt: dueAt } },
              ],
            },
            data: { manualSyncRetryAfter: dueAt },
          });
          await tx.telegramLeadRefreshStage.updateMany({
            where: {
              accountId: claim.accountId,
              status: 'PENDING',
              dueAt: { lt: dueAt },
            },
            data: { dueAt, updatedAt: now },
          });
        }
      })
      .catch((error) => {
        if (!(error instanceof LeadRefreshClaimLost)) throw error;
      });
  }
}
