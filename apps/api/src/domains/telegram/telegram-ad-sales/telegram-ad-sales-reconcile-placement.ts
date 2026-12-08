import { ConflictException } from '@nestjs/common';
import { Prisma, type TelegramAdSalePlacement } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { validNativeObservationIds } from '../telegram-channels/telegram-managed-post-initial-native-reconciliation.service';
import { assertPlacementDraftScheduleIdle } from './telegram-ad-sale-placement-draft-schedule-guard';
import { assertUnownedIdentity } from './telegram-ad-sale-placement-link-identity';
import { calculateAdPlacementDeleteAt } from './domain/sales-text';
import { calculateTelegramAdPlacementMetrics } from './telegram-ad-placement-metrics';
import { nextAdSaleEditVersion } from './telegram-ad-sale-payment-write';
import { isAdSalePlacementWriteConflict } from './telegram-ad-single-placement-publication';

const rawSelect = {
  id: true,
  telegramMessageId: true,
  postDate: true,
  viewsCount: true,
  reactionsCount: true,
} satisfies Prisma.TelegramPostSelect;

function validDate(date: Date | null | undefined): date is Date {
  return Boolean(date && Number.isFinite(date.getTime()));
}

/** Only locally observed, scoped identities can prove publication. */
async function readProof(
  db: Prisma.TransactionClient,
  placement: TelegramAdSalePlacement,
) {
  const scope = {
    workspaceId: placement.workspaceId,
    telegramChannelId: placement.telegramChannelId,
  };
  const rawById = (id: string) =>
    db.telegramPost.findFirst({
      where: { id, ...scope },
      select: rawSelect,
    });
  if (!placement.managedPostId) {
    const raw = placement.telegramPostId
      ? await rawById(placement.telegramPostId)
      : null;
    return raw &&
      validNativeObservationIds([raw.telegramMessageId]) &&
      validDate(raw.postDate)
      ? { managed: null, raw, publishedAt: raw.postDate }
      : null;
  }
  const managed = await db.telegramManagedPost.findFirst({
    where: { id: placement.managedPostId, ...scope },
    select: {
      id: true,
      updatedAt: true,
      status: true,
      publishedAt: true,
      telegramRemoteStatus: true,
      telegramIdVerificationStatus: true,
      telegramMessageIds: true,
      telegramScheduledMessageIds: true,
      telegramPostId: true,
      deliveryClaimOwner: true,
      deliveryClaimExpiresAt: true,
      nativeScheduleLineageRequired: true,
      scheduleAdmission: { select: { postId: true } },
      nativeRecovery: { select: { status: true } },
      nativeCancellationEvidence: { select: { postId: true } },
      sendOperations: {
        where: { status: { not: 'ACKED' } },
        select: { id: true },
        take: 1,
      },
    },
  });
  if (
    !managed ||
    managed.nativeScheduleLineageRequired ||
    managed.status !== 'PUBLISHED' ||
    managed.telegramRemoteStatus !== 'PUBLISHED' ||
    managed.telegramIdVerificationStatus !== 'VERIFIED' ||
    !validNativeObservationIds(managed.telegramMessageIds) ||
    managed.telegramScheduledMessageIds.length ||
    managed.deliveryClaimOwner ||
    managed.deliveryClaimExpiresAt ||
    managed.scheduleAdmission ||
    managed.nativeRecovery ||
    managed.nativeCancellationEvidence ||
    managed.sendOperations.length
  )
    return null;

  // Never substitute a different raw post for an already established link.
  const rawId = placement.telegramPostId ?? managed.telegramPostId;
  const raw = rawId
    ? await rawById(rawId)
    : await db.telegramPost.findFirst({
        where: { ...scope, telegramMessageId: managed.telegramMessageIds[0] },
        select: rawSelect,
      });
  if (
    (rawId && !raw) ||
    (raw &&
      (!validNativeObservationIds([raw.telegramMessageId]) ||
        !managed.telegramMessageIds.includes(raw.telegramMessageId))) ||
    (placement.telegramPostId &&
      managed.telegramPostId &&
      placement.telegramPostId !== managed.telegramPostId)
  )
    return null;
  const publishedAt = raw?.postDate ?? managed.publishedAt;
  return validDate(publishedAt) ? { managed, raw, publishedAt } : null;
}

/** The metrics query runs without publication locks; proof and exact placement
 * version are rechecked in a short, nonwaiting transaction before projection. */
export async function reconcileAdSalePlacementProjection(
  prisma: PrismaService,
  placement: TelegramAdSalePlacement,
): Promise<boolean> {
  if (!placement.managedPostId && !placement.telegramPostId) return false;
  const proof = await readProof(prisma, placement);
  if (!proof) return false;
  const metrics = await calculateTelegramAdPlacementMetrics(
    prisma,
    {
      agreedPrice: placement.agreedPrice,
      publishedAt:
        placement.status === 'PUBLISHED'
          ? (placement.publishedAt ?? proof.publishedAt)
          : proof.publishedAt,
    },
    proof.raw,
  );
  const data: Prisma.TelegramAdSalePlacementUncheckedUpdateInput = {};
  if (proof.raw) {
    if (
      metrics.actualViews24h != null &&
      metrics.actualViews24h !== placement.actualViews24h
    )
      data.actualViews24h = metrics.actualViews24h;
    if (
      metrics.actualViews48h != null &&
      metrics.actualViews48h !== placement.actualViews48h
    )
      data.actualViews48h = metrics.actualViews48h;
    if (
      metrics.actualViewsFinal != null &&
      metrics.actualViewsFinal !== placement.actualViewsFinal
    )
      data.actualViewsFinal = metrics.actualViewsFinal;
    if (
      metrics.actualReactionsFinal != null &&
      metrics.actualReactionsFinal !== placement.actualReactionsFinal
    )
      data.actualReactionsFinal = metrics.actualReactionsFinal;
    if (
      metrics.actualCpm != null &&
      !metrics.actualCpm.equals(placement.actualCpm ?? -1)
    )
      data.actualCpm = metrics.actualCpm;
  }
  const canProject =
    proof.managed &&
    !placement.deletedAt &&
    !placement.completedAt &&
    ['DRAFT', 'RESERVED', 'SCHEDULED', 'PUBLISHED'].includes(placement.status);
  if (canProject) {
    const newlyPublished = placement.status !== 'PUBLISHED';
    if (!placement.telegramPostId && proof.raw)
      data.telegramPostId = proof.raw.id;
    if (newlyPublished) data.status = 'PUBLISHED';
    const publishedAt = newlyPublished
      ? proof.publishedAt
      : (placement.publishedAt ?? proof.publishedAt);
    if (newlyPublished || !placement.publishedAt)
      data.publishedAt = publishedAt;
    if (newlyPublished || !placement.plannedDeleteAt) {
      const plannedDeleteAt = calculateAdPlacementDeleteAt({
        scheduledAt: placement.scheduledAt,
        publishedAt,
        deleteAfterHoursSnapshot: placement.deleteAfterHoursSnapshot,
        isPermanentSnapshot: placement.isPermanentSnapshot,
      });
      if (plannedDeleteAt || newlyPublished)
        data.plannedDeleteAt = plannedDeleteAt;
    }
  }
  if (!Object.keys(data).length) return false;
  const lifecycleChange = Boolean(
    data.status ||
    data.publishedAt ||
    data.plannedDeleteAt ||
    data.telegramPostId,
  );
  try {
    return await prisma.$transaction(async (tx) => {
      const { id, workspaceId, telegramAdSaleId, telegramChannelId } =
        placement;
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "TelegramAdSalePlacement"
        WHERE id=${id} AND "workspaceId"=${workspaceId}
          AND "telegramAdSaleId"=${telegramAdSaleId}
          AND "telegramChannelId"=${telegramChannelId}
        FOR UPDATE NOWAIT
      `;
      if (!locked.length) return false;
      const where = {
        id,
        workspaceId,
        telegramAdSaleId,
        telegramChannelId,
        updatedAt: placement.updatedAt,
        status: placement.status,
        managedPostId: placement.managedPostId,
        telegramPostId: placement.telegramPostId,
        scheduledAt: placement.scheduledAt,
        scheduledManagedAt: placement.scheduledManagedAt,
        publishedAt: placement.publishedAt,
        plannedDeleteAt: placement.plannedDeleteAt,
        deletedAt: placement.deletedAt,
        completedAt: placement.completedAt,
        deleteAfterHoursSnapshot: placement.deleteAfterHoursSnapshot,
        isPermanentSnapshot: placement.isPermanentSnapshot,
        agreedPrice: placement.agreedPrice,
        actualViews24h: placement.actualViews24h,
        actualViews48h: placement.actualViews48h,
        actualViewsFinal: placement.actualViewsFinal,
        actualReactionsFinal: placement.actualReactionsFinal,
        actualCpm: placement.actualCpm,
      } satisfies Prisma.TelegramAdSalePlacementWhereUniqueInput;
      if (
        !(await tx.telegramAdSalePlacement.findUnique({
          where,
          select: { id: true },
        }))
      )
        return false;
      await assertPlacementDraftScheduleIdle(tx, placement, false);
      if (lifecycleChange) {
        const sales = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM "TelegramAdSale" WHERE id=${telegramAdSaleId}
            AND "workspaceId"=${workspaceId}
            AND status IN ('DRAFT', 'RESERVED', 'CONFIRMED', 'IN_PROGRESS')
          FOR SHARE NOWAIT
        `;
        if (!sales.length) return false;
      }
      if (lifecycleChange && proof.managed) {
        // One canonical ownership fence for direct attach and reconciliation.
        // Lock the entire bounded alias closure before raw rows, even when
        // Telegram history has not yet materialized a raw record.
        await assertUnownedIdentity(
          tx,
          placement,
          proof.raw ? [proof.raw.id] : [],
          proof.managed.telegramMessageIds,
          proof.managed.id,
        );
      } else {
        if (proof.managed) {
          const rows = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT id FROM "TelegramManagedPost" WHERE id=${proof.managed.id}
              AND "workspaceId"=${workspaceId} AND "telegramChannelId"=${telegramChannelId}
            FOR SHARE NOWAIT
          `;
          if (!rows.length) return false;
        }
        if (proof.raw) {
          const rows = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT id FROM "TelegramPost" WHERE id=${proof.raw.id}
              AND "workspaceId"=${workspaceId} AND "telegramChannelId"=${telegramChannelId}
            FOR NO KEY UPDATE NOWAIT
          `;
          if (!rows.length) return false;
        }
      }
      const current = await readProof(tx, placement);
      if (!current || JSON.stringify(current) !== JSON.stringify(proof))
        return false;
      await tx.telegramAdSalePlacement.update({
        where: lifecycleChange
          ? {
              ...where,
              sale: {
                workspaceId,
                status: {
                  in: ['DRAFT', 'RESERVED', 'CONFIRMED', 'IN_PROGRESS'],
                },
              },
            }
          : where,
        data: {
          ...data,
          updatedAt: nextAdSaleEditVersion(placement.updatedAt),
        },
      });
      return lifecycleChange;
    });
  } catch (error) {
    if (
      error instanceof ConflictException ||
      isAdSalePlacementWriteConflict(error)
    )
      return false;
    throw error;
  }
}
