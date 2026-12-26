import type { NestExpressApplication } from '@nestjs/platform-express';

/**
 * Prisma returns BigInt columns (journal cursors, event ids) and JSON.stringify
 * throws on them, which turns any response carrying such a row into a 500.
 * They are sent as decimal strings: a number would lose precision.
 */
export function serializeBigIntInJson(app: NestExpressApplication) {
  app.set('json replacer', (_key: string, value: unknown) =>
    typeof value === 'bigint' ? value.toString() : value,
  );
}
