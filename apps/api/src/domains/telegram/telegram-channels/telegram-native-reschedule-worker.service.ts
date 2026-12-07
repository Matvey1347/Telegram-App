import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ContextIdFactory, ModuleRef } from '@nestjs/core';
import { isLocalTelegramBotRuntime } from '../../../config/deployment-config';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramImportDueWorker } from './telegram-import-due-worker';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import {
  assertNativeRescheduleClaim,
  assertNativeRescheduleSource,
  checkpointNativeReschedule,
  claimNativeReschedule,
  NATIVE_RESCHEDULE_ATTEMPTS,
  NativeRescheduleClaimLost,
  NativeRescheduleScopeChanged,
  nativeRescheduleOwner,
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
    if (!isLocalTelegramBotRuntime()) this.due.start();
  }
  onApplicationShutdown() {
    this.stopped = true;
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

  private async reconcileSavedEvidence(
    row: NativeRescheduleClaim,
    post: Awaited<ReturnType<TelegramNativeRescheduleWorker['current']>>,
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
      await this.prisma.$transaction((tx) =>
        checkpointNativeReschedule(tx, row, {
          status: 'SUCCESS',
          resultRevision: post.updatedAt,
          newMessageIds: receipt.newMessageIds,
        }),
      );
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
    let post = await this.current(row);
    if (await this.reconcileSavedEvidence(row, post)) return;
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
              checkActive();
            }),
          signal,
        },
        beforeNativeDispatch: beforeClaim,
        beforeNativePublicationMutation: async (tx) => {
          checkActive();
          await assertNativeRescheduleClaim(tx, row);
          await assertNativeRescheduleSource(tx, row);
          checkActive();
        },
        beforePreparationPersist: beforeClaim,
        afterSchedulePersisted: async (tx) => {
          checkActive();
          await assertNativeRescheduleClaim(tx, row);
          await assertNativeRescheduleSource(tx, row);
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
  }

  private async recordFailure(row: NativeRescheduleClaim, error: unknown) {
    try {
      const post = await this.current(row);
      if (await this.reconcileSavedEvidence(row, post)) return;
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
