import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ContextIdFactory, ModuleRef } from '@nestjs/core';
import { isLocalTelegramBotRuntime } from '../../../config/deployment-config';
import { requireUnrelatedPromotionPost } from './telegram-managed-post-ownership';
import { scheduledTaskWakeNotifier } from '../../../common/scheduled-task-wake-notifier';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramImportDueWorker } from './telegram-import-due-worker';
import {
  AD_PLACEMENT_NATIVE_RESCHEDULE,
  CROSS_PROMOTION_NATIVE_RESCHEDULE,
  type NativePlacementReschedulePort,
} from './telegram-native-reschedule-owner';
import { recoverRelatedNativeAcknowledgement } from './telegram-native-reschedule-ack-recovery';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import {
  assertNativeRescheduleClaim,
  assertUniqueNativeScheduleIdentity,
  assertNativeRescheduleSource,
  checkpointNativeReschedule,
  claimNativeReschedule,
  NATIVE_RESCHEDULE_ATTEMPTS,
  NativeRescheduleClaimLost,
  NativeRescheduleScopeChanged,
  nativeRescheduleOwner,
  nativeReschedulePlacementOwner,
  nextNativeRescheduleDue,
  ordinaryNativeRescheduleWhere,
  type NativeRescheduleClaim,
} from './telegram-native-reschedule-store';

const sameIds = (left: string[], right: string[]) =>
  left.length === right.length &&
  left.every((id, index) => id === right[index]);
const EXECUTION_LIMIT_MS = 90_000;

@Injectable()
export class TelegramNativeRescheduleWorker
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(TelegramNativeRescheduleWorker.name);
  private stopped = false;
  private readonly onReconciled = () => this.wake();
  private readonly due = new TelegramImportDueWorker(
    () => this.processNext(),
    () => nextNativeRescheduleDue(this.prisma),
    () => this.logger.warn('Could not process native rescheduling operations'),
  );
  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
  ) {}
  onApplicationBootstrap() {
    if (!isLocalTelegramBotRuntime()) {
      scheduledTaskWakeNotifier.on(
        'telegram-native-reschedule',
        this.onReconciled,
      );
      this.due.start();
    }
  }
  onApplicationShutdown() {
    this.stopped = true;
    scheduledTaskWakeNotifier.off(
      'telegram-native-reschedule',
      this.onReconciled,
    );
    this.due.stop();
  }
  wake() {
    if (!isLocalTelegramBotRuntime()) this.due.wake();
  }

  async processNext() {
    if (this.stopped || isLocalTelegramBotRuntime()) return false;
    const row = await claimNativeReschedule(this.prisma);
    if (!row) return false;
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.execute(row, controller.signal),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(new Error('Native reschedule execution deadline reached'));
          }, EXECUTION_LIMIT_MS);
          timer.unref?.();
        }),
      ]);
    } catch (error) {
      if (!(error instanceof NativeRescheduleClaimLost))
        await this.recordFailure(row, error);
    } finally {
      if (timer) clearTimeout(timer);
    }
    return true;
  }

  private async current(row: NativeRescheduleClaim) {
    return this.prisma.telegramManagedPost.findFirst({
      where: {
        id: row.postId,
        workspaceId: row.workspaceId,
        telegramChannelId: row.channelId,
      },
      select: {
        id: true,
        status: true,
        scheduleMode: true,
        scheduledAt: true,
        updatedAt: true,
        sourceId: true,
        nativeTelegramChatId: true,
        nativeTelegramUserId: true,
        publishMode: true,
        telegramRemoteStatus: true,
        telegramScheduledMessageIds: true,
        deliveryClaimOwner: true,
        deliveryClaimExpiresAt: true,
        nativeRecovery: {
          select: {
            owner: true,
            status: true,
            scheduledAt: true,
            sourceId: true,
            newMessageIds: true,
            cancelledAt: true,
          },
        },
        scheduleAdmission: { select: { postId: true } },
      },
    });
  }

  private original(
    row: NativeRescheduleClaim,
    post: Awaited<ReturnType<TelegramNativeRescheduleWorker['current']>>,
  ) {
    return Boolean(
      post &&
      post.status === 'SCHEDULED' &&
      post.scheduleMode === 'TELEGRAM_NATIVE' &&
      post.scheduledAt &&
      +post.scheduledAt === +row.originalScheduledAt &&
      +post.updatedAt === +row.expectedRevision &&
      post.sourceId === row.sourceId &&
      post.telegramRemoteStatus === 'SCHEDULED' &&
      sameIds(post.telegramScheduledMessageIds, row.oldMessageIds),
    );
  }

  private async placementPort(row: NativeRescheduleClaim) {
    const token = row.vpOperationId
      ? CROSS_PROMOTION_NATIVE_RESCHEDULE
      : nativeReschedulePlacementOwner(row)
        ? AD_PLACEMENT_NATIVE_RESCHEDULE
        : undefined;
    if (!token) return undefined;
    const context = ContextIdFactory.create();
    this.moduleRef.registerRequestByContextId(
      {
        headers: { 'x-workspace-id': row.workspaceId },
        user: { sub: row.actorUserId },
      },
      context,
    );
    return this.moduleRef.resolve<NativePlacementReschedulePort>(
      token,
      context,
      { strict: false },
    );
  }

  private deferAcknowledgementProjection(row: NativeRescheduleClaim) {
    return this.prisma.$transaction((tx) =>
      checkpointNativeReschedule(
        tx,
        row,
        row.attempts < NATIVE_RESCHEDULE_ATTEMPTS
          ? { status: 'PENDING', retryAfterMs: 1_000 * 2 ** (row.attempts - 1) }
          : { status: 'UNKNOWN', errorCode: 'RECONCILIATION_REQUIRED' },
      ),
    );
  }

  private async reconcileSavedEvidence(
    row: NativeRescheduleClaim,
    post: Awaited<ReturnType<TelegramNativeRescheduleWorker['current']>>,
    port?: NativePlacementReschedulePort,
    signal?: AbortSignal,
  ) {
    const receipt = post?.nativeRecovery;
    if (receipt?.owner !== nativeRescheduleOwner(row.id)) return false;
    if (
      receipt.status === 'ACKED' &&
      post?.scheduledAt &&
      +post.scheduledAt === +row.scheduledAt &&
      +receipt.scheduledAt === +row.scheduledAt &&
      receipt.sourceId === row.sourceId &&
      post.sourceId === row.sourceId &&
      post.nativeTelegramChatId === row.telegramChatId &&
      post.nativeTelegramUserId === row.telegramUserId &&
      receipt.newMessageIds.length &&
      sameIds(post.telegramScheduledMessageIds, receipt.newMessageIds) &&
      post.telegramRemoteStatus === 'SCHEDULED'
    ) {
      try {
        await this.prisma.$transaction(async (tx) => {
          if (port) {
            const confirmed = await tx.telegramManagedPost.findFirst({
              where: {
                id: row.postId,
                workspaceId: row.workspaceId,
                telegramChannelId: row.channelId,
                updatedAt: post.updatedAt,
                scheduledAt: row.scheduledAt,
                telegramScheduledMessageIds: { equals: receipt.newMessageIds },
              },
            });
            if (!confirmed) throw new NativeRescheduleScopeChanged();
            await port.projectAcknowledgement(tx, row, confirmed);
            await tx.telegramManagedPost.updateMany({
              where: {
                id: row.postId,
                workspaceId: row.workspaceId,
                telegramChannelId: row.channelId,
                deliveryClaimOwner: nativeRescheduleOwner(row.id),
                scheduledAt: row.scheduledAt,
                telegramScheduledMessageIds: { equals: receipt.newMessageIds },
              },
              data: {
                deliveryClaimOwner: null,
                deliveryClaimExpiresAt: null,
                updatedAt: post.updatedAt,
              },
            });
          }
          await checkpointNativeReschedule(tx, row, {
            status: 'SUCCESS',
            resultRevision: post.updatedAt,
            newMessageIds: receipt.newMessageIds,
          });
        });
      } catch (error) {
        if (!port || error instanceof NativeRescheduleClaimLost) throw error;
        await this.deferAcknowledgementProjection(row);
        return true;
      }
      port?.publishWake();
      return true;
    }
    if (port && receipt.status === 'ACKED') {
      try {
        if (signal) {
          await recoverRelatedNativeAcknowledgement(
            this.prisma,
            this.moduleRef,
            row,
            signal,
            port,
          );
          return true;
        }
      } catch (error) {
        if (error instanceof NativeRescheduleClaimLost) throw error;
      }
      await this.deferAcknowledgementProjection(row);
      return true;
    }
    if (
      ['STARTED', 'UNKNOWN', 'ACKED'].includes(receipt.status) ||
      receipt.cancelledAt
    ) {
      await this.prisma.$transaction((tx) =>
        checkpointNativeReschedule(tx, row, {
          status: 'UNKNOWN',
          errorCode: 'RECONCILIATION_REQUIRED',
        }),
      );
      return true;
    }
    return false;
  }

  private async execute(row: NativeRescheduleClaim, signal: AbortSignal) {
    const checkActive = () => {
      if (this.stopped || signal.aborted) throw new NativeRescheduleClaimLost();
    };
    const owner = nativeRescheduleOwner(row.id);
    const port = await this.placementPort(row);
    let post = await this.current(row);
    if (await this.reconcileSavedEvidence(row, post, port, signal)) return;
    if (row.attempts > NATIVE_RESCHEDULE_ATTEMPTS || !this.original(row, post))
      throw new NativeRescheduleScopeChanged();
    if (post?.deliveryClaimOwner === owner && !post.scheduleAdmission) {
      await this.prisma.$transaction(async (tx) => {
        const now = await assertNativeRescheduleClaim(tx, row, true);
        await tx.telegramManagedPost.updateMany({
          where: {
            ...ordinaryNativeRescheduleWhere(
              row.workspaceId,
              row.channelId,
              row.postId,
              nativeReschedulePlacementOwner(row),
            ),
            updatedAt: row.expectedRevision,
            scheduledAt: row.originalScheduledAt,
            sourceId: row.sourceId,
            telegramScheduledMessageIds: { equals: row.oldMessageIds },
            deliveryClaimOwner: owner,
            deliveryClaimExpiresAt: { lte: now },
          },
          data: {
            deliveryClaimOwner: null,
            deliveryClaimExpiresAt: null,
            updatedAt: row.expectedRevision,
          },
        });
      });
      post = await this.current(row);
    }
    if (
      !this.original(row, post) ||
      post?.deliveryClaimOwner ||
      post?.scheduleAdmission
    )
      throw new Error('Native schedule is not available for a new claim');
    const beforeClaim = async (
      tx: Parameters<typeof assertNativeRescheduleClaim>[0],
    ) => {
      checkActive();
      await assertNativeRescheduleClaim(tx, row, true);
      await assertNativeRescheduleSource(tx, row);
      await assertUniqueNativeScheduleIdentity(tx, row);
      if (!row.vpOperationId)
        await requireUnrelatedPromotionPost(tx, row.workspaceId, row.postId);
      await port?.assertBeforeMutation(tx, row);
      checkActive();
    };
    await this.prisma.$transaction(beforeClaim);
    const contextId = ContextIdFactory.create();
    this.moduleRef.registerRequestByContextId(
      {
        headers: { 'x-workspace-id': row.workspaceId },
        user: { sub: row.actorUserId },
      },
      contextId,
    );
    const publication = await this.moduleRef.resolve(
      TelegramManagedPostPublicationService,
      contextId,
      { strict: false },
    );
    checkActive();
    await publication.publishManagedPost(
      row.workspaceId,
      row.channelId,
      row.postId,
      row.scheduledAt,
      post?.publishMode === 'CAPTION_THEN_TEXT'
        ? 'CAPTION_THEN_TEXT'
        : 'IMAGES_THEN_TEXT',
      row.actorUserId,
      true,
      undefined,
      {
        ordinaryNativeReschedule: {
          owner,
          adPlacementOwner: nativeReschedulePlacementOwner(row),
          expectedRevision: row.expectedRevision,
          originalScheduledAt: row.originalScheduledAt,
          sourceId: row.sourceId,
          oldMessageIds: row.oldMessageIds,
          beforeClaim,
          assertActive: () =>
            this.prisma.$transaction(async (tx) => {
              checkActive();
              await assertNativeRescheduleClaim(tx, row);
              await assertNativeRescheduleSource(tx, row);
              await assertUniqueNativeScheduleIdentity(tx, row);
              await port?.assertBeforeMutation(tx, row);
              checkActive();
            }),
          signal,
        },
        ...(port && { captureNativeScheduleCheckpoint: true }),
        beforeNativeDispatch: async (tx, checkpoint) => {
          await beforeClaim(tx);
          await port?.captureDispatch(tx, row, checkpoint);
        },
        ...(port && {
          beforeNativeAckRelease: async (tx, confirmed) => {
            await port.projectAcknowledgement(tx, row, confirmed);
          },
        }),
        beforeNativePublicationMutation: async (tx) => {
          checkActive();
          await assertNativeRescheduleClaim(tx, row);
          await assertNativeRescheduleSource(tx, row);
          await assertUniqueNativeScheduleIdentity(tx, row);
          await port?.assertBeforeMutation(tx, row);
          checkActive();
        },
        beforePreparationPersist: beforeClaim,
        afterSchedulePersisted: async (tx) => {
          checkActive();
          await assertNativeRescheduleClaim(tx, row, false, !port);
          if (!port) await assertNativeRescheduleSource(tx, row);
          const confirmed = await tx.telegramManagedPost.findFirst({
            where: {
              id: row.postId,
              workspaceId: row.workspaceId,
              telegramChannelId: row.channelId,
              scheduledAt: row.scheduledAt,
              sourceId: row.sourceId,
              nativeTelegramChatId: row.telegramChatId,
              nativeTelegramUserId: row.telegramUserId,
              telegramRemoteStatus: 'SCHEDULED',
              nativeRecovery: {
                is: {
                  owner,
                  status: 'ACKED',
                  scheduledAt: row.scheduledAt,
                  sourceId: row.sourceId,
                },
              },
            },
            select: {
              updatedAt: true,
              telegramScheduledMessageIds: true,
              nativeRecovery: { select: { newMessageIds: true } },
            },
          });
          if (
            !confirmed?.nativeRecovery ||
            !confirmed.telegramScheduledMessageIds.length ||
            !sameIds(
              confirmed.telegramScheduledMessageIds,
              confirmed.nativeRecovery.newMessageIds,
            )
          )
            throw new NativeRescheduleScopeChanged();
          await checkpointNativeReschedule(tx, row, {
            status: 'SUCCESS',
            resultRevision: confirmed.updatedAt,
            newMessageIds: confirmed.telegramScheduledMessageIds,
          });
        },
      },
    );
    const saved =
      await this.prisma.telegramManagedPostNativeRescheduleOperation.findUnique(
        { where: { id: row.id }, select: { status: true } },
      );
    if (saved?.status !== 'SUCCESS')
      throw new Error('Native reschedule acknowledgement was not projected');
    port?.publishWake();
  }

  private async recordFailure(row: NativeRescheduleClaim, error: unknown) {
    try {
      const post = await this.current(row);
      if (
        await this.reconcileSavedEvidence(
          row,
          post,
          await this.placementPort(row),
        )
      )
        return;
      const unknown =
        post?.telegramRemoteStatus === 'UNKNOWN' ||
        Boolean(post?.scheduleAdmission);
      const retry =
        !unknown &&
        !(error instanceof NativeRescheduleScopeChanged) &&
        row.attempts < NATIVE_RESCHEDULE_ATTEMPTS &&
        this.original(row, post);
      await this.prisma.$transaction((tx) =>
        checkpointNativeReschedule(
          tx,
          row,
          unknown
            ? { status: 'UNKNOWN', errorCode: 'RECONCILIATION_REQUIRED' }
            : retry
              ? {
                  status: 'PENDING',
                  retryAfterMs: post?.deliveryClaimOwner
                    ? 120_000
                    : 1_000 * 2 ** (row.attempts - 1),
                }
              : {
                  status: 'FAILED',
                  errorCode: 'ORIGINAL_SCHEDULE_UNAVAILABLE',
                },
        ),
      );
    } catch (checkpointError) {
      if (!(checkpointError instanceof NativeRescheduleClaimLost))
        throw checkpointError;
    }
  }
}
