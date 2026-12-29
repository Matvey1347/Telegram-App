import type { CrossPromotionPlan } from '@prisma/client';
import type {
  CrossPromotionPlacementPost,
  CrossPromotionTargetInput,
} from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import { isPartnerOnlyPlan } from './cross-promotion-debt-only';

/** Active zero-post plans are recognizable only if somebody explicitly deferred an own exit. */
export async function partnerOnlyDebtHistory(
  prisma: PrismaService,
  workspaceId: string,
  rows: CrossPromotionPlan[],
) {
  const ids = rows
    .filter(
      (row) =>
        row.status === 'ACTIVE' &&
        isPartnerOnlyPlan({
          kind: row.kind,
          targets: row.targets as CrossPromotionTargetInput[],
          publicationPost: row.publicationPost as CrossPromotionPlacementPost,
        }),
    )
    .map((row) => row.id);
  if (!ids.length) return new Set<string>();
  const debts = await prisma.crossPromotionPendingPlacement.findMany({
    where: { workspaceId, planId: { in: ids }, side: 'MINE' },
    select: { planId: true },
    distinct: ['planId'],
  });
  return new Set(debts.map(({ planId }) => planId));
}
