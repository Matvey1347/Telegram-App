import { randomUUID } from 'node:crypto';
import {
  HttpException,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { type ContextId, ContextIdFactory, ModuleRef } from '@nestjs/core';
import { isLocalTelegramBotRuntime } from '../../../config/deployment-config';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramImportDueWorker } from '../telegram-channels/telegram-import-due-worker';
import {
  ManagedPostNativeScheduleWindowElapsed,
  ManagedPostScheduleCheckpointConflict,
} from '../telegram-channels/telegram-managed-post-schedule-admission';
import { TelegramAdSaleBotNotificationService } from './telegram-ad-sale-bot-notification.service';
import {
  advanceCheckoutStage,
  assertLiveCheckoutStage,
  type CheckoutStageClaim,
  CheckoutStageClaimLost,
  claimCheckoutScheduledConfirmation,
  claimCheckoutStage,
  findNextCheckoutStageDueAt,
} from './telegram-ad-sales-checkout-operation-store';
import { TelegramAdSalesService } from './telegram-ad-sales.service';

const MAX_ACTIVE_STAGES = 3;
const LEASE_MS = 120_000;
const MAX_ATTEMPTS = 3;

@Injectable()
export class TelegramAdSalesCheckoutWorker
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(TelegramAdSalesCheckoutWorker.name);
  private readonly owner = randomUUID();
  private active = 0;
  private stopped = false;
  private readonly dueWorker = new TelegramImportDueWorker(
    () => this.processNext(),
    () =>
      this.active >= MAX_ACTIVE_STAGES
        ? Promise.resolve(null)
        : findNextCheckoutStageDueAt(this.prisma),
    () => this.logger.warn('Checkout queue unavailable'),
  );

  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
  ) {}

  onApplicationBootstrap() {
    if (!isLocalTelegramBotRuntime()) this.dueWorker.start();
  }

  onApplicationShutdown() {
    this.stopped = true;
    this.dueWorker.stop();
  }

  wake() {
    if (!isLocalTelegramBotRuntime()) this.dueWorker.wake();
  }

  async processNext(): Promise<boolean> {
    if (
      this.stopped ||
      isLocalTelegramBotRuntime() ||
      this.active >= MAX_ACTIVE_STAGES
    )
      return false;
    const stage = await claimCheckoutStage(this.prisma, this.owner, LEASE_MS);
    if (!stage) return false;
    this.active += 1;
    void this.execute(stage)
      .catch(() => {
        this.logger.warn('Checkout stage will recover when its lease expires');
      })
      .finally(() => {
        this.active -= 1;
        this.wake();
      });
    return true;
  }

  private async execute(stage: CheckoutStageClaim) {
    try {
      const request = ContextIdFactory.create();
      this.moduleRef.registerRequestByContextId(
        {
          headers: { 'x-workspace-id': stage.workspaceId },
          user: { sub: stage.actorUserId },
        },
        request,
      );
      const sales = await this.moduleRef.resolve(
        TelegramAdSalesService,
        request,
        { strict: false },
      );
      const accepted = {
        channelId: stage.telegramChannelId,
        bookedAt: stage.bookedAt,
      };
      if (stage.phase === 'DRAFT') {
        const draft = stage.draft;
        if (
          !draft ||
          Array.isArray(draft) ||
          typeof draft !== 'object' ||
          typeof draft.title !== 'string' ||
          stage.attempts > MAX_ATTEMPTS
        ) {
          await this.settle(stage, 'FAILED', 'DRAFT_PREPARATION_FAILED');
          return;
        }
        await sales.createManagedPostFromPlacement(
          stage.actorUserId,
          stage.telegramAdSaleId,
          stage.telegramAdSalePlacementId,
          draft,
          {
            ...accepted,
            afterAttachment: (tx, managedPostId) =>
              advanceCheckoutStage(tx, stage, {
                phase: 'SCHEDULE',
                managedPostId,
              }),
          },
        );
        return;
      }

      if (!stage.managedPostId || (await this.hasNativeAdmission(stage))) {
        await this.settle(stage, 'VERIFY', 'SCHEDULE_RECONCILIATION_REQUIRED');
        return;
      }
      await sales.schedulePlacement(
        stage.actorUserId,
        stage.telegramAdSaleId,
        stage.telegramAdSalePlacementId,
        {},
        {
          confirm: false,
          checkout: {
            ...accepted,
            managedPostId: stage.managedPostId,
            beforeNativeDispatch: (tx) =>
              this.scheduleFence(async () => {
                const now = await assertLiveCheckoutStage(tx, stage);
                if (stage.bookedAt <= now)
                  throw new ManagedPostNativeScheduleWindowElapsed(true);
              }),
            beforeFailurePersist: (tx) =>
              this.scheduleFence(() => assertLiveCheckoutStage(tx, stage)),
            afterProjection: (tx) =>
              this.scheduleFence(() =>
                advanceCheckoutStage(tx, stage, { phase: 'SCHEDULED' }),
              ),
          },
        },
      );
      void this.confirmSchedule(stage, request).catch(() => undefined);
    } catch (error) {
      await this.recordFailure(stage, error);
    }
  }

  private async scheduleFence(check: () => Promise<unknown>) {
    try {
      await check();
    } catch (error) {
      if (!(error instanceof CheckoutStageClaimLost)) throw error;
      throw new ManagedPostScheduleCheckpointConflict(
        'The checkout stage changed.',
        { cause: error },
      );
    }
  }

  private async hasNativeAdmission(stage: CheckoutStageClaim) {
    if (!stage.managedPostId) return false;
    return Boolean(
      await this.prisma.telegramManagedPostScheduleAdmission.findUnique({
        where: {
          postId: stage.managedPostId,
          workspaceId: stage.workspaceId,
          channelId: stage.telegramChannelId,
        },
        select: { postId: true },
      }),
    );
  }

  private async confirmSchedule(stage: CheckoutStageClaim, request: ContextId) {
    const claimed = await claimCheckoutScheduledConfirmation(this.prisma, {
      id: stage.operationId,
      workspaceId: stage.workspaceId,
    });
    if (!claimed) return;
    const notifications = await this.moduleRef.resolve(
      TelegramAdSaleBotNotificationService,
      request,
      { strict: false },
    );
    await notifications.sendScheduledOnce(
      stage.actorUserId,
      stage.telegramAdSaleId,
    );
  }

  private async recordFailure(stage: CheckoutStageClaim, error: unknown) {
    if (
      error instanceof CheckoutStageClaimLost ||
      (error instanceof Error && error.cause instanceof CheckoutStageClaimLost)
    )
      return;
    const status =
      error instanceof HttpException ? error.getStatus() : undefined;
    if (stage.phase === 'SCHEDULE' && (await this.hasNativeAdmission(stage))) {
      await this.settle(stage, 'VERIFY', 'SCHEDULE_RECONCILIATION_REQUIRED');
      return;
    }
    if (
      error instanceof ManagedPostNativeScheduleWindowElapsed &&
      error.retryWithLocalSource &&
      stage.attempts < MAX_ATTEMPTS
    ) {
      await this.transition(stage, { phase: 'SCHEDULE' });
      return;
    }
    if (stage.phase === 'SCHEDULE' && stage.bookedAt <= new Date()) {
      await this.settle(stage, 'VERIFY', 'SCHEDULE_DEADLINE_ELAPSED');
      return;
    }
    if (
      stage.attempts < MAX_ATTEMPTS &&
      (status === undefined ||
        status === 409 ||
        status === 429 ||
        status >= 500)
    ) {
      await this.transition(stage, {
        phase: stage.phase,
        delayMs: 1_000 * 2 ** (stage.attempts - 1),
      });
      return;
    }
    await this.settle(
      stage,
      'FAILED',
      stage.phase === 'DRAFT'
        ? 'DRAFT_PREPARATION_FAILED'
        : 'SCHEDULE_PREPARATION_FAILED',
    );
  }

  private settle(
    stage: CheckoutStageClaim,
    phase: 'VERIFY' | 'FAILED',
    errorCode: string,
  ) {
    return this.transition(stage, { phase, errorCode });
  }

  private async transition(
    stage: CheckoutStageClaim,
    result: Parameters<typeof advanceCheckoutStage>[2],
  ) {
    try {
      await this.prisma.$transaction((tx) =>
        advanceCheckoutStage(tx, stage, result),
      );
    } catch (error) {
      if (!(error instanceof CheckoutStageClaimLost)) throw error;
    }
  }
}
