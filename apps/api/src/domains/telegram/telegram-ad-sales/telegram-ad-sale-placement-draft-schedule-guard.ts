import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

export class PlacementDraftScheduleInProgress extends ConflictException {
  constructor() {
    super(
      'This placement has an active draft and schedule operation that must be resolved first.',
    );
  }
}

export async function assertPlacementDraftScheduleIdle(
  tx: Prisma.TransactionClient,
  placement: { id: string; workspaceId: string },
  includeNativeReschedule = true,
) {
  await assertNoActiveDraftSchedule(tx, {
    workspaceId: placement.workspaceId,
    telegramAdSalePlacementId: placement.id,
  }, includeNativeReschedule);
}

export async function lockIdlePlacementDraftSchedule(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  saleId: string,
  placementId: string,
) {
  await tx.$executeRaw`
    SELECT id FROM "TelegramAdSalePlacement"
    WHERE id=${placementId} AND "workspaceId"=${workspaceId}
      AND "telegramAdSaleId"=${saleId}
    FOR UPDATE NOWAIT
  `;
  await assertPlacementDraftScheduleIdle(tx, { id: placementId, workspaceId });
}

export async function assertSaleDraftSchedulesIdle(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  saleId: string,
  lockSale = false,
  expectedSaleUpdatedAt?: Date,
) {
  if (lockSale) {
    // Admission holds a shared sale lock until the operation is committed.
    await tx.$executeRaw`
      SELECT id FROM "TelegramAdSale"
      WHERE id=${saleId} AND "workspaceId"=${workspaceId}
      FOR UPDATE NOWAIT
    `;
  }
  await assertNoActiveDraftSchedule(tx, {
    workspaceId,
    telegramAdSaleId: saleId,
  });
  if (
    expectedSaleUpdatedAt &&
    !(await tx.telegramAdSale.findFirst({
      where: { id: saleId, workspaceId, updatedAt: expectedSaleUpdatedAt },
      select: { id: true },
    }))
  )
    throw new ConflictException(
      'The sale changed while preparing its cancellation or deletion.',
    );
}

async function assertNoActiveDraftSchedule(
  tx: Prisma.TransactionClient,
  scope:
    | { workspaceId: string; telegramAdSalePlacementId: string }
    | { workspaceId: string; telegramAdSaleId: string },
  includeNativeReschedule = true,
) {
  const operation =
    await tx.telegramAdSalePlacementDraftScheduleOperation.findFirst({
      where: {
        ...scope,
        phase: { in: ['DRAFT', 'SCHEDULE', 'VERIFY'] },
      },
      select: { id: true },
    });
  if (operation) throw new PlacementDraftScheduleInProgress();
  if (!includeNativeReschedule) return;
  const native = await tx.telegramManagedPostNativeRescheduleOperation?.findFirst?.({
    where: { workspaceId: scope.workspaceId, ...("telegramAdSalePlacementId" in scope ? { adSalePlacementId: scope.telegramAdSalePlacementId } : { adSaleId: scope.telegramAdSaleId }), status: { in: ['PENDING','RUNNING','UNKNOWN'] } },
    select: { id: true },
  });
  if (native) throw new PlacementDraftScheduleInProgress();
}

/** Sale destruction uses a frozen sale version across remote work. Advance it
 * with each durable effect that can change the required cleanup targets. */
export async function advanceDraftScheduleSaleVersion(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  saleId: string,
  scheduled = false,
) {
  const count = await tx.$executeRaw`
    UPDATE "TelegramAdSale"
    SET "updatedAt"=GREATEST("updatedAt" + INTERVAL '1 millisecond',
      clock_timestamp() AT TIME ZONE 'UTC'),
      status=CASE WHEN ${scheduled} AND status='CONFIRMED'
        THEN 'IN_PROGRESS'::"TelegramAdSaleStatus" ELSE status END
    WHERE id=${saleId} AND "workspaceId"=${workspaceId}
      AND status IN ('RESERVED','CONFIRMED','IN_PROGRESS')
  `;
  if (count !== 1) throw new ConflictException('The accepted sale changed.');
}
