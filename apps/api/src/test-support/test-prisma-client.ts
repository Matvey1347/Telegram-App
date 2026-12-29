import { Prisma, PrismaClient } from '@prisma/client';

/**
 * PrismaClient for a PostgreSQL spec. Specs must not call `new PrismaClient(...)`:
 * each call gets its own type, which tsc compares with the whole client again.
 * With 122 calls that took the API typecheck above 8 GB. The one exception is a
 * spec that needs typed `$on('query')` events.
 */
export function testPrismaClient(options: Prisma.PrismaClientOptions): PrismaClient {
  return new PrismaClient(options) as unknown as PrismaClient;
}
