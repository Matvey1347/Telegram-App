import type { CrossPromotionPlan } from '@prisma/client';

/** Status shown to users after considering tracking and published placements. */
export function readPromotionStatus(input: {
  status: CrossPromotionPlan['status'];
  interrupted: boolean;
  ended: boolean;
  liveOwn: boolean;
  hasPartnerPlacements: boolean;
  activePlacement: boolean;
  partnerOnlyActive?: boolean;
}): CrossPromotionPlan['status'] {
  const {
    status,
    interrupted,
    ended,
    liveOwn,
    hasPartnerPlacements,
    activePlacement,
    partnerOnlyActive,
  } = input;
  if (interrupted) return 'DRAFT';
  if (ended) return 'COMPLETED';
  if (status === 'ACTIVE' && partnerOnlyActive) return 'ACTIVE';
  if (status === 'ACTIVE' && !liveOwn && !hasPartnerPlacements) return 'DRAFT';
  if (status === 'ACTIVE' || status === 'SCHEDULED')
    return activePlacement ? 'ACTIVE' : 'SCHEDULED';
  return status;
}
