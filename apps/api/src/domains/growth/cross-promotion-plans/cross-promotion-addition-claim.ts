import { HttpStatus } from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  badRequest,
  StructuredHttpException,
} from '../../../common/http/structured-http-error';
import { PrismaService } from '../../../prisma/prisma.service';
import { RESCHEDULING_TIMEOUT_MS } from './cross-promotion-plan-input';

/** An interrupted pending addition may only be recovered by that same debt. */
export function pendingClaimOwner(token: string | null | undefined) {
  const match = /^pending:([^:]+):[0-9a-f-]{36}$/i.exec(token ?? '');
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

const held = () =>
  new StructuredHttpException(HttpStatus.CONFLICT, {
    code: 'CROSS_PROMOTION_PLAN_HELD',
    message: 'The promotion is being changed right now, try again in a moment',
  });

export async function claimAddition(
  prisma: PrismaService,
  workspaceId: string,
  id: string,
  pendingId?: string,
  preserveError = false,
) {
  const interruptedBefore = new Date(Date.now() - RESCHEDULING_TIMEOUT_MS);
  const row = await prisma.crossPromotionPlan.findFirst({
    where: {
      id,
      workspaceId,
      OR: [
        { status: { in: ['SCHEDULED', 'ACTIVE', 'COMPLETED'] } },
        {
          status: 'RESCHEDULING',
          claimType: 'ADDITION',
          updatedAt: { lt: interruptedBefore },
        },
      ],
    },
    select: {
      status: true,
      revision: true,
      claimPreviousStatus: true,
      claimToken: true,
    },
  });
  const previousStatus =
    row?.status === 'RESCHEDULING' ? row.claimPreviousStatus : row?.status;
  if (row?.status === 'RESCHEDULING') {
    const owner = pendingClaimOwner(row.claimToken);
    if (owner && owner !== pendingId) {
      const ownerClosed =
        owner &&
        (await prisma.crossPromotionPendingPlacement.findFirst({
          where: {
            id: owner,
            planId: id,
            workspaceId,
            placementPostIds: { equals: [] },
            OR: [{ dismissedAt: { not: null } }, { resolvedAt: { not: null } }],
          },
          select: { id: true },
        }));
      if (!ownerClosed) throw held();
    }
  }
  const token = pendingId
    ? `pending:${encodeURIComponent(pendingId)}:${randomUUID()}`
    : randomUUID();
  const taken =
    row &&
    previousStatus &&
    ['SCHEDULED', 'ACTIVE', 'COMPLETED'].includes(previousStatus)
      ? await prisma.crossPromotionPlan.updateManyAndReturn({
          where: {
            id,
            workspaceId,
            status: row.status,
            revision: row.revision,
            ...(row.status === 'RESCHEDULING' && {
              claimType: 'ADDITION',
              claimToken: row.claimToken,
              updatedAt: { lt: interruptedBefore },
            }),
          },
          data: {
            status: 'RESCHEDULING',
            ...(!preserveError && { lastError: null }),
            claimType: 'ADDITION',
            claimToken: token,
            claimPreviousStatus: previousStatus,
          },
          select: { revision: true },
        })
      : [];
  if (!row || !taken.length) {
    // Say which: another change is running (try again), or no post can be
    // added to this promotion any more.
    const busy = await prisma.crossPromotionPlan.findFirst({
      where: { id, workspaceId, status: 'RESCHEDULING' },
      select: { id: true },
    });
    if (busy || row) throw held();
    throw badRequest(
      'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
      'A post can no longer be added to this promotion',
    );
  }
  return {
    previousStatus: previousStatus as 'SCHEDULED' | 'ACTIVE' | 'COMPLETED',
    revision: taken[0].revision,
    token,
  };
}
