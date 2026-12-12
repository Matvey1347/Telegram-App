import { HttpException, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  notFound,
  StructuredHttpException,
} from '../../../common/http/structured-http-error';
import type { PrismaService } from '../../../prisma/prisma.service';

const logger = new Logger('CrossPromotionPlanLock');

/** The plan could not be locked or marked: refused, and may be sent again. */
export function planUnavailable(planId: string, error: unknown) {
  const code = (error as { code?: unknown } | null)?.code;
  logger.warn(
    `CROSS_PROMOTION_PLAN_LOCK_FAILED ${planId} ${typeof code === 'string' ? code : 'UNKNOWN'}`,
  );
  return new StructuredHttpException(HttpStatus.SERVICE_UNAVAILABLE, {
    code: 'CROSS_PROMOTION_PLAN_HOLD_UNAVAILABLE',
    message: 'The promotion is busy right now, try again in a moment',
  });
}

/**
 * Runs `run` in one transaction on one connection, under the row lock of the
 * plan. A job and a request outside a job both look for each other here and
 * write here, so neither slips in between the other's look and write. The
 * write must be a statement of `tx`: one made on another connection would
 * outlive a transaction that timed out and lost the lock.
 *
 * Answers `null` for a plan that is not in the workspace. What `run` throws
 * is the caller's; a lock that cannot be taken is a 503.
 */
export function underPlanLock<T>(
  prisma: PrismaService,
  workspaceId: string,
  planId: string,
  run: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T | null> {
  let thrown: { error: unknown } | undefined;
  return prisma
    .$transaction(
      async (tx) => {
        // A plan row kept by another writer: answer soon instead of waiting.
        await tx.$executeRaw`SET LOCAL lock_timeout = '2s'`;
        // NO KEY: rows that refer to the plan are still written meanwhile.
        const found = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "CrossPromotionPlan"
          WHERE "id" = ${planId} AND "workspaceId" = ${workspaceId}
          FOR NO KEY UPDATE`;
        if (!found.length) return null;
        try {
          return await run(tx);
        } catch (error) {
          thrown = { error };
          throw error;
        }
      },
      // Every statement sees what was committed before it began, so the look
      // under the lock sees what the other side wrote while it was awaited.
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    )
    .catch((error: unknown) => {
      if (thrown?.error === error || error instanceof HttpException) {
        throw error;
      }
      throw planUnavailable(planId, error);
    });
}

/** True while a request outside a job is changing the plan. */
export async function planHeld(
  db: Pick<Prisma.TransactionClient, 'crossPromotionPlanHold'>,
  planId: string,
  at = new Date(),
) {
  const hold = await db.crossPromotionPlanHold.findFirst({
    where: { planId, heldUntil: { gte: at } },
    select: { id: true },
  });
  return Boolean(hold);
}

/**
 * The job side of the exclusion: makes a job of a saved plan active unless a
 * request outside a job is changing the plan. `activate` writes the job row
 * with the client it is given, in the transaction that holds the lock.
 */
export async function activatePlanJob<T>(
  prisma: PrismaService,
  { workspaceId, subjectId }: { workspaceId: string; subjectId: string },
  activate: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  const done = await underPlanLock(
    prisma,
    workspaceId,
    subjectId,
    async (tx) => {
      if (await planHeld(tx, subjectId)) {
        throw new StructuredHttpException(HttpStatus.CONFLICT, {
          code: 'CROSS_PROMOTION_PLAN_HELD',
          message:
            'The promotion is being changed right now, try again in a moment',
        });
      }
      return { result: await activate(tx) };
    },
  );
  if (!done) {
    throw notFound(
      'CROSS_PROMOTION_PLAN_NOT_FOUND',
      'Cross-promotion plan not found',
    );
  }
  return done.result;
}
