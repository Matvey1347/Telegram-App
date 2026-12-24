import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';

export type LoginAttemptHit = { count: number; resetAt: Date };

/** Shared (multi-instance) counter storage with a fixed TTL window per key. */
export abstract class LoginAttemptStore {
  abstract hit(key: string, windowMs: number): Promise<LoginAttemptHit>;
  abstract clear(key: string): Promise<void>;
}

@Injectable()
export class PrismaLoginAttemptStore extends LoginAttemptStore {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  /** One atomic upsert: the window is opened or the counter incremented in the database. */
  async hit(key: string, windowMs: number): Promise<LoginAttemptHit> {
    const rows = await this.prisma.$queryRaw<LoginAttemptHit[]>`
      INSERT INTO "AuthLoginAttempt" ("key", "count", "resetAt")
      VALUES (${key}, 1, now() + (${windowMs}::int * interval '1 millisecond'))
      ON CONFLICT ("key") DO UPDATE SET
        "count" = CASE WHEN "AuthLoginAttempt"."resetAt" <= now()
          THEN 1 ELSE "AuthLoginAttempt"."count" + 1 END,
        "resetAt" = CASE WHEN "AuthLoginAttempt"."resetAt" <= now()
          THEN now() + (${windowMs}::int * interval '1 millisecond')
          ELSE "AuthLoginAttempt"."resetAt" END
      RETURNING "count", "resetAt"`;
    if (rows[0].count === 1) {
      // Opportunistic TTL cleanup, only when a new window opens.
      await this.prisma.authLoginAttempt.deleteMany({
        where: { resetAt: { lt: new Date() } },
      });
    }
    return rows[0];
  }

  async clear(key: string): Promise<void> {
    await this.prisma.authLoginAttempt.deleteMany({ where: { key } });
  }
}
