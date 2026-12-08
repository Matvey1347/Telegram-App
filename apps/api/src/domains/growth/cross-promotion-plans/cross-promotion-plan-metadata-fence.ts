import { ConflictException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { readTelegramImportClock } from '../../telegram/telegram-channels/telegram-import-operation-time';
import { assertNoPendingLifecycleDeletion } from './cross-promotion-lifecycle-deletion-fence';
import { assertLegacyDirectSchedulingAllowed } from './cross-promotion-direct-stage.store';

type MetadataScope = { workspaceId: string; actorUserId: string };
type PlanRevision = { id: string; updatedAt: Date };

/** Serialize metadata mutations against every admitted plan effect. */
export async function withPromotionMetadataLocks<T>(
  prisma: PrismaService,
  scope: MetadataScope,
  plans: PlanRevision[],
  action: (tx: Prisma.TransactionClient, now: Date) => Promise<T>,
) {
  return prisma
    .$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL lock_timeout='100ms'`;
      const member = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM "WorkspaceMember" WHERE "workspaceId"=${scope.workspaceId} AND "userId"=${scope.actorUserId} FOR SHARE NOWAIT`;
      if (!member.length)
        throw new ForbiddenException('Access denied for this workspace.');
      for (const plan of [...plans].sort((a, b) => a.id.localeCompare(b.id))) {
        const locked = await tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM "CrossPromotionPlan" WHERE id=${plan.id} AND "workspaceId"=${scope.workspaceId} AND "updatedAt"=(${plan.updatedAt.toISOString()}::timestamptz AT TIME ZONE 'UTC') FOR UPDATE NOWAIT`;
        if (!locked.length)
          throw new ConflictException(
            'The promotion changed. Refresh before editing.',
          );
        await assertLegacyDirectSchedulingAllowed(
          tx,
          scope.workspaceId,
          plan.id,
        );
        await assertNoPendingLifecycleDeletion(tx, {
          workspaceId: scope.workspaceId,
          planId: plan.id,
        });
      }
      return action(tx, await readTelegramImportClock(tx));
    })
    .catch((error) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        const adapter = error.meta?.driverAdapterError as
          | { cause?: { originalCode?: string } }
          | undefined;
        if (
          error.code === 'P2025' ||
          (error.code === 'P2010' &&
            (error.meta?.code === '55P03' ||
              adapter?.cause?.originalCode === '55P03'))
        )
          throw new ConflictException(
            'The promotion changed. Refresh before editing.',
          );
      }
      throw error;
    });
}

export function commitPromotionMetadata(
  prisma: PrismaService,
  scope: MetadataScope & { planId: string; expectedRevision: Date },
  data: Prisma.CrossPromotionPlanUncheckedUpdateInput,
) {
  return withPromotionMetadataLocks(
    prisma,
    scope,
    [{ id: scope.planId, updatedAt: scope.expectedRevision }],
    (tx, now) =>
      tx.crossPromotionPlan.update({
        where: {
          id: scope.planId,
          workspaceId: scope.workspaceId,
          updatedAt: scope.expectedRevision,
        },
        data: {
          ...data,
          updatedAt: new Date(Math.max(+now, +scope.expectedRevision + 1)),
        },
      }),
  );
}
