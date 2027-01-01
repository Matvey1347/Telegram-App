import type { Prisma } from '@prisma/client';
import { isDebtOnlySchedule } from './cross-promotion-debt-only';
import { pendingPlacementRows } from './cross-promotion-pending-placement';
import { saveRefusal } from './cross-promotion-save-refusal';
import type { ScheduleCrossPromotionPlanDto } from './dto';

const wasUsed = (placementPostIds: unknown) =>
  !Array.isArray(placementPostIds) || placementPostIds.length > 0;

/**
 * Writes the pending publications of a plan that was just taken for
 * rescheduling, in the transaction of that claim.
 *
 * A form that does not show the open ones (the classic window) only adds to
 * them. A form that shows them names them in `replacedPendingIds`, by their id
 * or by the client id it sent before: what it holds now, a post or another
 * deferral, comes instead of them. Without this a deferred publication filled
 * in the form would stay open and could be published a second time; for the
 * same reason a form that misses an open one is out of date and is refused.
 */
export async function savePendingOfReschedule(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  planId: string,
  dto: ScheduleCrossPromotionPlanDto,
) {
  const named = dto.replacedPendingIds;
  let rows = pendingPlacementRows(workspaceId, dto.pendingPlacements ?? []);
  if (named) {
    const stored = await tx.crossPromotionPendingPlacement.findMany({
      where: { workspaceId, planId },
    });
    const isOpen = (item: (typeof stored)[number]) =>
      !item.resolvedAt && !item.dismissedAt;
    const replaced = stored.filter(
      (item) => item.side === 'MINE' && isOpen(item),
    );
    // The form shows every open own debt, so one it does not name was added
    // elsewhere since it was opened, and a closed one was dropped there.
    if (
      replaced.some(
        ({ id, clientId }) => !named.includes(id) && !named.includes(clientId),
      ) ||
      stored.some((item) => named.includes(item.id) && !isOpen(item))
    )
      throw saveRefusal('CROSS_PROMOTION_PLAN_CHANGED');
    // A post made for it may still go out: it must be settled on the card.
    if (replaced.some((item) => wasUsed(item.placementPostIds)))
      throw saveRefusal('CROSS_PROMOTION_PLAN_HELD');
    const { count } = await tx.crossPromotionPendingPlacement.deleteMany({
      where: {
        workspaceId,
        planId,
        id: { in: replaced.map(({ id }) => id) },
        resolvedAt: null,
        dismissedAt: null,
        placementPostIds: { equals: [] },
      },
    });
    if (count !== replaced.length)
      throw saveRefusal('CROSS_PROMOTION_PLAN_CHANGED');
    // A closed one keeps its client id; a new deferral must not be lost to it.
    // The new id follows from the closed row, so a repeated save adds nothing.
    const closed = new Map(
      stored
        .filter((item) => !isOpen(item))
        .map(({ clientId, id }) => [clientId, id]),
    );
    const freeClientId = (clientId: string): string => {
      const closedId = closed.get(clientId);
      return closedId ? freeClientId(`${clientId}-${closedId}`) : clientId;
    };
    rows = rows.map((row) => ({
      ...row,
      clientId: freeClientId(row.clientId),
    }));
  }
  // The same form saved again adds nothing.
  if (rows.length)
    await tx.crossPromotionPendingPlacement.createMany({
      data: rows.map((row) => ({ ...row, planId })),
      skipDuplicates: true,
    });
  const debtOnly = isDebtOnlySchedule(dto);
  if (debtOnly || named)
    await tx.crossPromotionPlan.updateMany({
      where: { id: planId, workspaceId },
      data: { deferredOwnOnly: debtOnly },
    });
}
