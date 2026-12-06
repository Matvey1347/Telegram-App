import { randomUUID } from 'node:crypto';
import {
  HttpException,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ContextIdFactory, ModuleRef } from '@nestjs/core';
import { isLocalTelegramBotRuntime } from '../../../config/deployment-config';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramImportDueWorker } from '../telegram-channels/telegram-import-due-worker';
import {
  ManagedPostNativeScheduleWindowElapsed,
  ManagedPostScheduleCheckpointConflict,
} from '../telegram-channels/telegram-managed-post-schedule-admission';
import { TelegramAdSalesHttpAuthorizationService } from './telegram-ad-sales-http-authorization.service';
import { TelegramAdSalesService } from './telegram-ad-sales.service';
import {
  executePlacementDraftCreation,
  executePlacementDraftSchedule,
} from './telegram-ad-sales-placement-draft-schedule-effect';
import {
  advancePlacementDraftSchedule,
  claimPlacementDraftSchedule,
  findNextPlacementDraftScheduleDueAt,
  PlacementDraftScheduleClaimLost,
  type PlacementDraftScheduleClaim,
  type PlacementDraftScheduleOutcome,
} from './telegram-ad-sales-placement-draft-schedule-store';
import { isAdSalePlacementWriteConflict } from './telegram-ad-single-placement-publication';

const leaseMs = 120_000;
const maxAttempts = 3;

@Injectable()
export class TelegramAdSalesPlacementDraftScheduleWorker
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(
    TelegramAdSalesPlacementDraftScheduleWorker.name,
  );
  private readonly owner = randomUUID();
  private active = false;
  private stopped = false;
  private readonly driver = new TelegramImportDueWorker(
    () => this.processNext(),
    () =>
      this.active
        ? Promise.resolve(null)
        : findNextPlacementDraftScheduleDueAt(this.prisma),
    () => this.logger.warn('Placement draft and schedule queue unavailable'),
  );

  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
  ) {}

  onApplicationBootstrap() {
    if (!isLocalTelegramBotRuntime()) this.driver.start();
  }

  onApplicationShutdown() {
    this.stopped = true;
    this.driver.stop();
  }

  wake() {
    if (!this.stopped && !isLocalTelegramBotRuntime()) this.driver.wake();
  }

  async processNext(): Promise<boolean> {
    if (this.stopped || this.active || isLocalTelegramBotRuntime())
      return false;
    this.active = true;
    try {
      const claim = await claimPlacementDraftSchedule(
        this.prisma,
        this.owner,
        leaseMs,
      );
      if (!claim || this.stopped) {
        this.active = false;
        return false;
      }
      void this.runClaim(claim)
        .catch(() => {
          this.logger.warn(
            'Placement draft and schedule will recover after lease expiry',
          );
        })
        .finally(() => {
          this.active = false;
          this.wake();
        });
      return true;
    } catch (error) {
      this.active = false;
      throw error;
    }
  }

  async runClaim(claim: PlacementDraftScheduleClaim) {
    try {
      if (this.stopped) return;
      const request = ContextIdFactory.create();
      this.moduleRef.registerRequestByContextId(
        {
          headers: { 'x-workspace-id': claim.workspaceId },
          user: { sub: claim.actorUserId },
        },
        request,
      );
      const [sales, access] = await Promise.all([
        this.moduleRef.resolve(TelegramAdSalesService, request, {
          strict: false,
        }),
        this.moduleRef.resolve(
          TelegramAdSalesHttpAuthorizationService,
          request,
          { strict: false },
        ),
      ]);
      if (this.stopped) return;
      const currentAuthorization = access.placementEditFence(
        claim.actorUserId,
        claim.telegramAdSaleId,
        claim.telegramAdSalePlacementId,
      );
      const fence: ReturnType<typeof access.placementEditFence> = async (
        tx,
        workspaceId,
      ) => {
        if (this.stopped || workspaceId !== claim.workspaceId)
          throw new PlacementDraftScheduleClaimLost();
        await currentAuthorization(tx, workspaceId);
        if (this.stopped) throw new PlacementDraftScheduleClaimLost();
      };
      if (claim.phase === 'DRAFT') {
        if (claim.attempts > maxAttempts)
          return await this.settle(claim, {
            phase: 'FAILED',
            errorCode: 'DRAFT_ATTEMPTS_EXHAUSTED',
          });
        await executePlacementDraftCreation(sales, claim, fence);
      } else {
        const progress = await this.readScheduleProgress(claim);
        if (
          !progress ||
          progress.scheduleAdmission ||
          progress.status === 'PUBLISHED'
        ) {
          // A generic PUBLISHED identity does not bind the historical native
          // queue IDs to the channel message IDs. Keep this operation fenced.
          await this.settle(claim, {
            phase: 'VERIFY',
            errorCode: 'SCHEDULE_RECONCILIATION_REQUIRED',
          });
          return;
        }
        // Even after the retry budget, the already-ACKed SCHEDULED branch
        // may recover by projection alone and cannot start another RPC.
        if (claim.attempts > maxAttempts && progress.status !== 'SCHEDULED') {
          await this.settle(claim, {
            phase: 'VERIFY',
            errorCode: 'SCHEDULE_RECONCILIATION_REQUIRED',
          });
          return;
        }
        await executePlacementDraftSchedule(
          sales,
          claim,
          fence,
          progress.status === 'SCHEDULED' ||
            claim.errorCode === 'SCHEDULE_ACK_READBACK' ||
            Boolean(claim.nativeDispatchStartedAt),
        );
      }
    } catch (error) {
      await this.recordFailure(claim, error);
    }
  }

  private readScheduleProgress(
    claim: Extract<PlacementDraftScheduleClaim, { phase: 'SCHEDULE' }>,
  ) {
    return this.prisma.telegramManagedPost.findFirst({
      where: {
        id: claim.managedPostId,
        workspaceId: claim.workspaceId,
        telegramChannelId: claim.telegramChannelId,
      },
      select: {
        status: true,
        scheduleAdmission: { select: { postId: true } },
        telegramRemoteStatus: true,
        deliveryClaimOwner: true,
      },
    });
  }

  private async recordFailure(
    claim: PlacementDraftScheduleClaim,
    error: unknown,
  ) {
    if (
      this.stopped ||
      error instanceof PlacementDraftScheduleClaimLost ||
      (error instanceof Error &&
        error.cause instanceof PlacementDraftScheduleClaimLost)
    )
      return;
    const transientLock =
      isAdSalePlacementWriteConflict(error) ||
      (error instanceof ManagedPostScheduleCheckpointConflict &&
        isAdSalePlacementWriteConflict(error.cause));
    if (claim.phase === 'SCHEDULE') {
      const [current, operation] = await Promise.all([
        this.readScheduleProgress(claim),
        this.prisma.telegramAdSalePlacementDraftScheduleOperation.findUnique({
          where: {
            id: claim.id,
            workspaceId: claim.workspaceId,
            owner: claim.owner,
          },
          select: { nativeDispatchStartedAt: true },
        }),
      ]);
      if (
        current?.status === 'SCHEDULED' &&
        !current.scheduleAdmission &&
        !current.deliveryClaimOwner &&
        claim.attempts < maxAttempts
      ) {
        await this.settle(claim, {
          phase: 'SCHEDULE',
          delayMs: 0,
          errorCode: 'SCHEDULE_ACK_READBACK',
        });
        return;
      }
      if (
        !current ||
        current.scheduleAdmission ||
        current.status !== 'DRAFT' ||
        current.telegramRemoteStatus !== 'NONE' ||
        current.deliveryClaimOwner ||
        operation?.nativeDispatchStartedAt ||
        claim.errorCode === 'SCHEDULE_ACK_READBACK'
      ) {
        await this.settle(claim, {
          phase: 'VERIFY',
          errorCode: 'SCHEDULE_RECONCILIATION_REQUIRED',
        });
        return;
      }
      if (
        error instanceof ManagedPostNativeScheduleWindowElapsed &&
        error.retryWithLocalSource &&
        claim.attempts < maxAttempts
      ) {
        await this.settle(claim, { phase: 'SCHEDULE', delayMs: 0 });
        return;
      }
      if (
        error instanceof ManagedPostScheduleCheckpointConflict &&
        !transientLock
      ) {
        await this.settle(claim, {
          phase: 'VERIFY',
          errorCode: 'SCHEDULE_RECONCILIATION_REQUIRED',
        });
        return;
      }
    }
    const status =
      error instanceof HttpException ? error.getStatus() : undefined;
    if (
      claim.attempts < maxAttempts &&
      (transientLock || status === 429 || status === undefined || status >= 500)
    ) {
      await this.settle(claim, {
        phase: claim.phase,
        delayMs: 1000 * 2 ** claim.attempts,
        errorCode: 'TEMPORARY_FAILURE',
      });
      return;
    }
    await this.settle(claim, {
      phase: 'FAILED',
      errorCode:
        claim.phase === 'DRAFT' ? 'DRAFT_CREATION_FAILED' : 'SCHEDULE_FAILED',
    });
  }

  private async settle(
    claim: PlacementDraftScheduleClaim,
    outcome: PlacementDraftScheduleOutcome,
  ) {
    try {
      await this.prisma.$transaction((tx) =>
        advancePlacementDraftSchedule(tx, claim, outcome),
      );
    } catch (error) {
      if (!(error instanceof PlacementDraftScheduleClaimLost)) throw error;
    }
  }
}
