import { ResponseCacheService } from '../../../common/response-cache.service';
import { randomUUID } from 'node:crypto';
import {
  HttpException,
  Injectable,
  Logger,
  Optional,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ContextIdFactory, ModuleRef } from '@nestjs/core';
import { isLocalTelegramBotRuntime } from '../../../config/deployment-config';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramImportDueWorker } from '../telegram-channels/telegram-import-due-worker';
import { assertPlacementDraftScheduleIdle } from './telegram-ad-sale-placement-draft-schedule-guard';
import { TelegramAdSalesHttpAuthorizationService } from './telegram-ad-sales-http-authorization.service';
import { TelegramAdSalesService } from './telegram-ad-sales.service';
import {
  assertLivePriceBatchClaim,
  claimPriceBatchStage,
  completePriceBatchStage,
  failPriceBatchClaim,
  findNextPriceBatchWakeAt,
  PriceBatchClaimLost,
  type PriceBatchClaim,
} from './telegram-ad-sales-price-batch.store';
import {
  priceBatchTargetHash,
  priceBatchSaleHash,
  priceBatchTargetHasExactPost,
  priceBatchTargetSelect,
} from './telegram-ad-sales-price-batch-target';
import { isAdSalePlacementWriteConflict } from './telegram-ad-single-placement-publication';

class PriceBatchTargetChanged extends Error {
  constructor() {
    super('The accepted price batch target changed.');
  }
}

@Injectable()
export class TelegramAdSalesPriceBatchWorker
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(TelegramAdSalesPriceBatchWorker.name);
  private readonly owner = randomUUID();
  private active = false;
  private stopped = false;
  private readonly driver = new TelegramImportDueWorker(
    () => this.processNext(),
    () => findNextPriceBatchWakeAt(this.prisma),
    () => this.logger.warn('Placement price batch queue unavailable'),
  );
  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
    @Optional() private readonly responseCache?: ResponseCacheService,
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

  async processNext() {
    if (this.stopped || this.active || isLocalTelegramBotRuntime())
      return false;
    this.active = true;
    try {
      const claim = await claimPriceBatchStage(this.prisma, this.owner);
      if (!claim || this.stopped) return false;
      await this.runClaim(claim);
      return true;
    } finally {
      this.active = false;
    }
  }

  async runClaim(claim: PriceBatchClaim) {
    try {
      if (this.stopped) return;
      const context = ContextIdFactory.create();
      this.moduleRef.registerRequestByContextId(
        {
          headers: { 'x-workspace-id': claim.workspaceId },
          user: { sub: claim.actorUserId },
        },
        context,
      );
      const [sales, access] = await Promise.all([
        this.moduleRef.resolve(TelegramAdSalesService, context, {
          strict: false,
        }),
        this.moduleRef.resolve(
          TelegramAdSalesHttpAuthorizationService,
          context,
          { strict: false },
        ),
      ]);
      await access.requireSale(
        claim.actorUserId,
        claim.telegramAdSaleId,
        'edit',
      );
      const authorize = access.placementEditFence(
        claim.actorUserId,
        claim.telegramAdSaleId,
        claim.telegramAdSalePlacementId,
      );
      if (this.stopped) return;
      await sales.updatePlacement(
        claim.actorUserId,
        claim.telegramAdSaleId,
        claim.telegramAdSalePlacementId,
        {
          expectedUpdatedAt: claim.expectedUpdatedAt.toISOString(),
          agreedPrice: Number(claim.agreedPrice),
        },
        {
          beforeWrite: async (tx, workspaceId) => {
            if (this.stopped || workspaceId !== claim.workspaceId)
              throw new PriceBatchClaimLost();
            await tx.$executeRaw`SET LOCAL lock_timeout = '100ms'`;
            await authorize(tx, workspaceId);
            await assertLivePriceBatchClaim(tx, claim);
            await assertPlacementDraftScheduleIdle(tx, {
              id: claim.telegramAdSalePlacementId,
              workspaceId,
            });
            const [linked] = await tx.$queryRaw<
              { managedPostId: string | null }[]
            >`
            SELECT "managedPostId" FROM "TelegramAdSalePlacement"
            WHERE id=${claim.telegramAdSalePlacementId} AND "workspaceId"=${workspaceId}
              AND "telegramAdSaleId"=${claim.telegramAdSaleId} AND "telegramChannelId"=${claim.telegramChannelId}
          `;
            if (!linked) throw new PriceBatchTargetChanged();
            if (linked.managedPostId)
              await tx.$queryRaw`
            SELECT id FROM "TelegramManagedPost"
            WHERE id=${linked.managedPostId} AND "workspaceId"=${workspaceId}
              AND "telegramChannelId"=${claim.telegramChannelId}
            FOR SHARE NOWAIT
          `;
            const target = await tx.telegramAdSalePlacement.findFirst({
              where: {
                id: claim.telegramAdSalePlacementId,
                workspaceId,
                telegramAdSaleId: claim.telegramAdSaleId,
                telegramChannelId: claim.telegramChannelId,
              },
              select: priceBatchTargetSelect,
            });
            const sale = await tx.telegramAdSale.findFirst({
              where: {
                id: claim.telegramAdSaleId,
                workspaceId,
                updatedAt: claim.currentSaleUpdatedAt,
              },
            });
            if (
              !target ||
              !sale ||
              priceBatchSaleHash(sale) !== claim.saleSnapshotHash ||
              !priceBatchTargetHasExactPost(target) ||
              priceBatchTargetHash(target) !== claim.targetSnapshotHash
            )
              throw new PriceBatchTargetChanged();
            if (this.stopped) throw new PriceBatchClaimLost();
          },
          afterWrite: async (tx, placement) => {
            if (this.stopped) throw new PriceBatchClaimLost();
            if (
              placement.id !== claim.telegramAdSalePlacementId ||
              placement.workspaceId !== claim.workspaceId ||
              placement.telegramAdSaleId !== claim.telegramAdSaleId ||
              placement.telegramChannelId !== claim.telegramChannelId ||
              !placement.agreedPrice.equals(claim.agreedPrice) ||
              placement.updatedAt <= claim.expectedUpdatedAt
            )
              throw new PriceBatchTargetChanged();
            await assertLivePriceBatchClaim(tx, claim);
            const [sale] = await tx.$queryRaw<{ updatedAt: Date }[]>`
            UPDATE "TelegramAdSale" SET "updatedAt"=GREATEST("updatedAt"+INTERVAL '1 millisecond', clock_timestamp() AT TIME ZONE 'UTC')
            WHERE id=${claim.telegramAdSaleId} AND "workspaceId"=${claim.workspaceId}
              AND "updatedAt"=(${claim.currentSaleUpdatedAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')
            RETURNING "updatedAt"
          `;
            if (!sale || this.stopped) throw new PriceBatchClaimLost();
            await completePriceBatchStage(
              tx,
              claim,
              placement.updatedAt,
              sale.updatedAt,
            );
          },
        },
      );
      this.invalidateCommittedReadModels(claim);
    } catch (error) {
      if (error instanceof PriceBatchClaimLost || this.stopped) return;
      if (this.responseCache) {
        const committed =
          await this.prisma.telegramAdSalePriceBatchStage.findFirst({
            where: {
              id: claim.stageId,
              operationId: claim.operationId,
              phase: 'SUCCESS',
            },
            select: { id: true },
          });
        if (committed) {
          this.invalidateCommittedReadModels(claim);
          return;
        }
      }
      const status = error instanceof HttpException ? error.getStatus() : null;
      const changed = error instanceof PriceBatchTargetChanged;
      const code = changed
        ? 'PRICE_BATCH_TARGET_CHANGED'
        : status === 400
          ? 'PRICE_BATCH_FINANCIAL_CONSTRAINT'
          : status === 403 || status === 404
            ? 'PRICE_BATCH_SCOPE_CHANGED'
            : status === 409
              ? 'PRICE_BATCH_CONFLICT'
              : 'PRICE_BATCH_LOCAL_FAILURE';
      const retryable =
        !changed &&
        (status === null ||
          status === 409 ||
          isAdSalePlacementWriteConflict(error));
      await this.prisma.$transaction((tx) =>
        failPriceBatchClaim(tx, claim, code, retryable),
      );
    }
  }
  private invalidateCommittedReadModels(claim: PriceBatchClaim) {
    this.responseCache?.clearWorkspacePaths(claim.workspaceId, [
      '/dashboard/',
      '/transactions',
      '/telegram-channels?',
      '/telegram-channels/lifecycle',
      '/telegram-channel-networks',
      `/telegram-channels/${claim.telegramChannelId}/financial-summary`,
      `/telegram-channels/${claim.telegramChannelId}/analytics`,
    ]);
  }
}
