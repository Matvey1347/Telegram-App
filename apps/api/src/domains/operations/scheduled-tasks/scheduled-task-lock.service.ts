import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service';

const DEFAULT_LEASE_TTL_MS = 10 * 60_000;

export async function readScheduledTaskClock(tx: Prisma.TransactionClient) {
  const [clock] = await tx.$queryRaw<{ now: Date }[]>`
    SELECT clock_timestamp() AT TIME ZONE 'UTC' AS now
  `;
  return clock.now;
}

@Injectable()
export class ScheduledTaskLockService {
  constructor(private readonly prisma: PrismaService) {}

  async acquire(params: {
    lockKey: string;
    taskKey: string;
    workspaceId: string | null;
    ownerId: string;
    ttlMs?: number;
  }) {
    const ttlMs = params.ttlMs ?? DEFAULT_LEASE_TTL_MS;
    const affected = await this.prisma.$executeRaw(Prisma.sql`
      INSERT INTO "ScheduledTaskLease"
        ("id", "lockKey", "taskKey", "workspaceId", "ownerId", "expiresAt", "updatedAt")
      VALUES (
        ${randomUUID()}, ${params.lockKey}, ${params.taskKey},
        ${params.workspaceId}, ${params.ownerId},
        (clock_timestamp() AT TIME ZONE 'UTC') + ${ttlMs}::double precision * INTERVAL '1 millisecond',
        clock_timestamp() AT TIME ZONE 'UTC'
      )
      ON CONFLICT ("lockKey") DO UPDATE SET
        "ownerId" = EXCLUDED."ownerId",
        "expiresAt" = (clock_timestamp() AT TIME ZONE 'UTC') + ${ttlMs}::double precision * INTERVAL '1 millisecond',
        "updatedAt" = clock_timestamp() AT TIME ZONE 'UTC'
      WHERE "ScheduledTaskLease"."expiresAt" <= (clock_timestamp() AT TIME ZONE 'UTC')
    `);
    return affected === 1;
  }

  /** Locks only this attempt's lease. Check expiry after acquiring every needed row lock. */
  async lockAttempt(
    tx: Prisma.TransactionClient,
    lockKey: string,
    ownerId: string,
  ) {
    const [lease] = await tx.$queryRaw<{ expiresAt: Date }[]>`
      SELECT "expiresAt"
      FROM "ScheduledTaskLease"
      WHERE "lockKey" = ${lockKey} AND "ownerId" = ${ownerId}
      FOR UPDATE
    `;
    return lease?.expiresAt ?? null;
  }

  async release(lockKey: string, ownerId: string) {
    await this.prisma.scheduledTaskLease.deleteMany({
      where: { lockKey, ownerId },
    });
  }

  async renew(lockKey: string, ownerId: string, ttlMs = DEFAULT_LEASE_TTL_MS) {
    return this.prisma.$transaction(async (tx) => {
      const expiresAt = await this.lockAttempt(tx, lockKey, ownerId);
      if (!expiresAt) return { count: 0 };
      const now = await readScheduledTaskClock(tx);
      if (expiresAt <= now) return { count: 0 };
      return tx.scheduledTaskLease.updateMany({
        where: { lockKey, ownerId },
        data: { expiresAt: new Date(now.getTime() + ttlMs) },
      });
    });
  }
}
