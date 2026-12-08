import { ConflictException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type {
  Prisma,
  TelegramManagedPost,
  TelegramManagedPostNativeRescheduleOperation,
} from '@prisma/client';
import {
  validNativeScheduleCheckpoint,
  type TelegramNativeScheduleCheckpoint,
} from '@api/telegram/shared/mtproto/telegram-native-schedule-lineage';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { readTelegramImportClock } from '../telegram-channels/telegram-import-operation-time';
import { nativeRescheduleOwner } from '../telegram-channels/telegram-native-reschedule-store';
import type {
  NativePlacementAdmission,
  NativePlacementRescheduleInput,
  NativePlacementReschedulePort,
} from '../telegram-channels/telegram-native-reschedule-owner';
import { managedPostScheduleContentHash } from '../telegram-channels/telegram-managed-post-schedule-admission';
import { managedPostSendPayloadHash } from '../telegram-channels/telegram-managed-post-send-journal.service';
import { recordPlacementNativeScheduleAck } from '../telegram-channels/telegram-managed-post-placement-schedule-ack';
import { validNativeObservationIds } from '../telegram-channels/telegram-managed-post-native-observation-lock';
import {
  advanceDraftScheduleSaleVersion,
  assertPlacementDraftScheduleIdle,
} from './telegram-ad-sale-placement-draft-schedule-guard';
import { nextAdSaleEditVersion } from './telegram-ad-sale-payment-write';
import { TelegramAdSalesHttpAuthorizationService } from './telegram-ad-sales-http-authorization.service';
import { readCheckpoint } from './telegram-ad-sales-native-publication-evidence';
import { NATIVE_PUBLICATION_LINEAGE_WAKE_KEY } from './telegram-ad-sales-native-publication-due.store';

const changed = () =>
  new ConflictException(
    'The original advertising schedule changed or requires reconciliation.',
  );
const sameIds = (left: string[], right: string[]) =>
  left.length === right.length && left.every((id, i) => id === right[i]);
type Binding = NativePlacementAdmission & NativePlacementRescheduleInput;

@Injectable()
export class TelegramAdSaleNativeReschedulePort implements NativePlacementReschedulePort {
  constructor(
    private readonly access: TelegramAdSalesHttpAuthorizationService,
  ) {}

  private async lockPlacement(
    tx: Prisma.TransactionClient,
    scope: Binding,
    authorize: boolean,
    requireVersion = authorize,
  ) {
    await tx.$executeRaw`SET LOCAL lock_timeout = '100ms'`;
    if (authorize)
      await this.access.placementEditFence(
        scope.actorUserId,
        scope.adSaleId,
        scope.adSalePlacementId,
      )(tx, scope.workspaceId);
    else
      await tx.$queryRaw`SELECT id FROM "TelegramAdSalePlacement" WHERE id=${scope.adSalePlacementId} AND "workspaceId"=${scope.workspaceId} AND "telegramAdSaleId"=${scope.adSaleId} FOR UPDATE NOWAIT`;
    const placement = await tx.telegramAdSalePlacement.findFirst({
      where: {
        id: scope.adSalePlacementId,
        workspaceId: scope.workspaceId,
        telegramAdSaleId: scope.adSaleId,
        telegramChannelId: scope.channelId,
        managedPostId: scope.postId,
        scheduledAt: scope.originalPlacementScheduledAt,
        ...(requireVersion && { updatedAt: scope.expectedPlacementRevision }),
        status: 'SCHEDULED',
        publishedAt: null,
        deletedAt: null,
      },
    });
    if (!placement) throw changed();
    return placement;
  }

  private binding(row: TelegramManagedPostNativeRescheduleOperation): Binding {
    if (
      !row.adSaleId ||
      !row.adSalePlacementId ||
      !row.expectedPlacementRevision ||
      !row.originalPlacementScheduledAt ||
      !row.replacementNativeScheduleOperationId
    )
      throw changed();
    return {
      ...row,
      adSaleId: row.adSaleId,
      adSalePlacementId: row.adSalePlacementId,
      expectedPlacementRevision: row.expectedPlacementRevision,
      originalPlacementScheduledAt: row.originalPlacementScheduledAt,
    };
  }

  private async verifyPrior(
    tx: Prisma.TransactionClient,
    scope: Binding,
    priorId: string,
    projection = false,
  ) {
    const prior =
      await tx.telegramAdSalePlacementDraftScheduleOperation.findFirst({
        where: {
          id: priorId,
          workspaceId: scope.workspaceId,
          managedPostId: scope.postId,
          telegramAdSaleId: scope.adSaleId,
          telegramAdSalePlacementId: scope.adSalePlacementId,
          telegramChannelId: scope.channelId,
          bookedAt: scope.originalScheduledAt,
          phase: 'SCHEDULED',
          supersededByOperationId: null,
        },
      });
    await tx.$queryRaw`SELECT "operationId" FROM "TelegramAdSalePlacementNativeScheduleAck" WHERE "operationId"=${priorId}::uuid AND "workspaceId"=${scope.workspaceId} FOR UPDATE NOWAIT`;
    const ack = await tx.telegramAdSalePlacementNativeScheduleAck.findUnique({
      where: { operationId: priorId, workspaceId: scope.workspaceId },
    });
    const now = await readTelegramImportClock(tx);
    if (
      !prior ||
      !ack ||
      ack.managedPostId !== scope.postId ||
      +ack.bookedAt !== +scope.originalScheduledAt ||
      ack.sourceId !== scope.sourceId ||
      ack.telegramChatId !== scope.telegramChatId ||
      ack.telegramUserId !== scope.telegramUserId ||
      !sameIds(ack.scheduledMessageIds, scope.oldMessageIds) ||
      ack.publicationVerifiedAt ||
      (!projection &&
        ack.manualPublicationCheckUntil &&
        ack.manualPublicationCheckUntil > now) ||
      (!projection &&
        ack.publicationCheckOwner &&
        ack.publicationCheckDueAt &&
        ack.publicationCheckDueAt > now)
    )
      throw changed();
  }

  async prepareAdmission(tx: Prisma.TransactionClient, scope: Binding) {
    await this.lockPlacement(tx, scope, true);
    await assertPlacementDraftScheduleIdle(tx, {
      workspaceId: scope.workspaceId,
      id: scope.adSalePlacementId,
    });
    const post = await tx.telegramManagedPost.findFirstOrThrow({
      where: {
        id: scope.postId,
        workspaceId: scope.workspaceId,
        telegramChannelId: scope.channelId,
        updatedAt: scope.expectedRevision,
      },
      select: { nativeScheduleLineageRequired: true },
    });
    const prior =
      await tx.telegramAdSalePlacementDraftScheduleOperation.findMany({
        where: {
          workspaceId: scope.workspaceId,
          telegramAdSaleId: scope.adSaleId,
          telegramAdSalePlacementId: scope.adSalePlacementId,
          managedPostId: scope.postId,
          phase: 'SCHEDULED',
          supersededByOperationId: null,
        },
        select: { id: true },
        take: 2,
      });
    if (
      prior.length > 1 ||
      (post.nativeScheduleLineageRequired && prior.length !== 1)
    )
      throw changed();
    const priorId = prior[0]?.id ?? null;
    if (priorId) await this.verifyPrior(tx, scope, priorId);
    return {
      priorNativeScheduleOperationId: priorId,
      replacementNativeScheduleOperationId: randomUUID(),
    };
  }

  async assertBeforeMutation(
    tx: Prisma.TransactionClient,
    row: TelegramManagedPostNativeRescheduleOperation,
  ) {
    const scope = this.binding(row);
    await this.lockPlacement(tx, scope, true, false);
    const busy =
      await tx.telegramAdSalePlacementDraftScheduleOperation.findFirst({
        where: {
          workspaceId: scope.workspaceId,
          telegramAdSalePlacementId: scope.adSalePlacementId,
          phase: { in: ['DRAFT', 'SCHEDULE', 'VERIFY'] },
        },
        select: { id: true },
      });
    if (busy) throw changed();
    if (row.priorNativeScheduleOperationId)
      await this.verifyPrior(tx, scope, row.priorNativeScheduleOperationId);
  }

  async captureDispatch(
    tx: Prisma.TransactionClient,
    row: TelegramManagedPostNativeRescheduleOperation,
    checkpoint?: TelegramNativeScheduleCheckpoint,
  ) {
    if (!checkpoint || !validNativeScheduleCheckpoint(checkpoint))
      throw changed();
    const saved =
      await tx.telegramManagedPostNativeRescheduleOperation.findFirst({
        where: {
          id: row.id,
          workspaceId: row.workspaceId,
          status: 'RUNNING',
          claimToken: row.claimToken,
        },
        select: {
          nativeDispatchStartedAt: true,
          nativeUpdatesCheckpoint: true,
        },
      });
    if (!saved) throw changed();
    if (saved.nativeDispatchStartedAt) {
      if (!saved.nativeUpdatesCheckpoint) throw changed();
      return;
    }
    const changedRow =
      await tx.telegramManagedPostNativeRescheduleOperation.updateMany({
        where: {
          id: row.id,
          workspaceId: row.workspaceId,
          status: 'RUNNING',
          claimToken: row.claimToken,
          nativeDispatchStartedAt: null,
        },
        data: {
          nativeDispatchStartedAt: await readTelegramImportClock(tx),
          nativeUpdatesCheckpoint: checkpoint,
        },
      });
    if (changedRow.count !== 1) throw changed();
  }

  async projectAcknowledgement(
    tx: Prisma.TransactionClient,
    row: TelegramManagedPostNativeRescheduleOperation,
    post: TelegramManagedPost,
  ) {
    const scope = this.binding(row);
    const saved =
      await tx.telegramManagedPostNativeRescheduleOperation.findFirst({
        where: {
          id: row.id,
          workspaceId: row.workspaceId,
          status: 'RUNNING',
          claimToken: row.claimToken,
        },
      });
    if (
      !saved?.nativeDispatchStartedAt ||
      !saved.nativeUpdatesCheckpoint ||
      !saved.replacementNativeScheduleOperationId
    )
      throw changed();
    if (
      post.id !== scope.postId ||
      post.workspaceId !== scope.workspaceId ||
      post.telegramChannelId !== scope.channelId ||
      post.status !== 'SCHEDULED' ||
      post.scheduleMode !== 'TELEGRAM_NATIVE' ||
      +post.scheduledAt! !== +scope.scheduledAt ||
      post.sourceId !== scope.sourceId ||
      post.nativeTelegramChatId !== scope.telegramChatId ||
      post.nativeTelegramUserId !== scope.telegramUserId ||
      post.telegramRemoteStatus !== 'SCHEDULED' ||
      !validNativeObservationIds(post.telegramScheduledMessageIds)
    )
      throw changed();
    const recovery = await tx.telegramManagedPostNativeRecovery.findUnique({
      where: { postId: post.id },
    });
    if (
      !recovery ||
      recovery.owner !== nativeRescheduleOwner(row.id) ||
      recovery.status !== 'ACKED' ||
      +recovery.scheduledAt !== +row.scheduledAt ||
      !sameIds(recovery.newMessageIds, post.telegramScheduledMessageIds)
    )
      throw changed();
    if (saved.resultPlacementRevision) {
      const current = await tx.telegramAdSalePlacement.findFirst({
        where: {
          id: scope.adSalePlacementId,
          workspaceId: scope.workspaceId,
          telegramAdSaleId: scope.adSaleId,
          managedPostId: post.id,
          scheduledAt: scope.scheduledAt,
          scheduledManagedAt: scope.scheduledAt,
          updatedAt: saved.resultPlacementRevision,
        },
      });
      if (!current) throw changed();
      return saved.resultPlacementRevision;
    }
    const placement = await this.lockPlacement(tx, scope, false);
    if (saved.priorNativeScheduleOperationId)
      await this.verifyPrior(
        tx,
        scope,
        saved.priorNativeScheduleOperationId,
        true,
      );
    const id = saved.replacementNativeScheduleOperationId;
    const revision = nextAdSaleEditVersion(placement.updatedAt);
    await tx.telegramAdSalePlacementDraftScheduleOperation.create({
      data: {
        id,
        workspaceId: scope.workspaceId,
        actorUserId: scope.actorUserId,
        clientCommandId: id,
        requestHash: managedPostSendPayloadHash({ nativeRescheduleId: row.id }),
        telegramAdSaleId: scope.adSaleId,
        telegramAdSalePlacementId: scope.adSalePlacementId,
        telegramChannelId: scope.channelId,
        nativeDispatchStartedAt: saved.nativeDispatchStartedAt,
        nativeUpdatesCheckpoint: readCheckpoint(saved.nativeUpdatesCheckpoint),
        bookedAt: scope.scheduledAt,
        expectedUpdatedAt: scope.expectedPlacementRevision,
        telegramAdProductId: placement.telegramAdProductId,
        timezone: placement.timezone,
        topDurationMinutesSnapshot: placement.topDurationMinutesSnapshot,
        feedDurationHoursSnapshot: placement.feedDurationHoursSnapshot,
        deleteAfterHoursSnapshot: placement.deleteAfterHoursSnapshot,
        isPermanentSnapshot: placement.isPermanentSnapshot,
        managedPostId: post.id,
        attachedPlacementUpdatedAt: placement.updatedAt,
        attachedPostUpdatedAt: scope.expectedRevision,
        attachedPostContentHash: managedPostScheduleContentHash(post),
        phase: 'VERIFY',
        replacementForNativeRescheduleId: row.id,
      },
    });
    const admission = await tx.telegramManagedPostScheduleAdmission.findUnique({
      where: { postId: post.id },
    });
    if (admission)
      await recordPlacementNativeScheduleAck(tx, admission, post, id);
    else
      await tx.telegramAdSalePlacementNativeScheduleAck.create({
        data: {
          operationId: id,
          workspaceId: scope.workspaceId,
          managedPostId: post.id,
          bookedAt: scope.scheduledAt,
          postUpdatedAt: post.updatedAt,
          sourceId: scope.sourceId,
          telegramChatId: scope.telegramChatId,
          telegramUserId: scope.telegramUserId,
          scheduledMessageIds: post.telegramScheduledMessageIds,
        },
      });
    const marked = await tx.telegramManagedPost.updateMany({
      where: {
        id: post.id,
        workspaceId: scope.workspaceId,
        updatedAt: post.updatedAt,
      },
      data: {
        nativeScheduleLineageRequired: true,
        nativeSchedulePublicationVerifiedAt: null,
        updatedAt: post.updatedAt,
      },
    });
    if (marked.count !== 1) throw changed();
    if (saved.priorNativeScheduleOperationId) {
      const old =
        await tx.telegramAdSalePlacementDraftScheduleOperation.updateMany({
          where: {
            id: saved.priorNativeScheduleOperationId,
            workspaceId: scope.workspaceId,
            supersededByOperationId: null,
          },
          data: { supersededByOperationId: id },
        });
      const retired =
        await tx.telegramAdSalePlacementNativeScheduleAck.updateMany({
          where: {
            operationId: saved.priorNativeScheduleOperationId,
            workspaceId: scope.workspaceId,
            publicationVerifiedAt: null,
          },
          data: {
            publicationCheckDueAt: null,
            publicationCheckOwner: null,
            manualPublicationCheckOwner: null,
            manualPublicationCheckUntil: null,
          },
        });
      if (old.count !== 1 || retired.count !== 1) throw changed();
    }
    await tx.telegramAdSalePlacement.update({
      where: {
        id: placement.id,
        workspaceId: scope.workspaceId,
        updatedAt: placement.updatedAt,
      },
      data: {
        scheduledAt: scope.scheduledAt,
        scheduledManagedAt: scope.scheduledAt,
        updatedAt: revision,
        plannedDeleteAt: null,
      },
    });
    await advanceDraftScheduleSaleVersion(
      tx,
      scope.workspaceId,
      scope.adSaleId,
      true,
    );
    await tx.telegramAdSalePlacementDraftScheduleOperation.update({
      where: { id },
      data: {
        phase: 'SCHEDULED',
        resultPlacementUpdatedAt: revision,
        resultPostUpdatedAt: post.updatedAt,
      },
    });
    const now = await readTelegramImportClock(tx);
    await tx.telegramAdSalePlacementNativeScheduleAck.update({
      where: { operationId: id },
      data: {
        publicationCheckDueAt: new Date(
          Math.max(+scope.scheduledAt + 5_000, +now),
        ),
      },
    });
    await tx.telegramManagedPostNativeRescheduleOperation.update({
      where: { id: row.id },
      data: { resultPlacementRevision: revision },
    });
    return revision;
  }

  publishWake() {
    notifyScheduledTaskDueWorkChanged(NATIVE_PUBLICATION_LINEAGE_WAKE_KEY);
  }
}
