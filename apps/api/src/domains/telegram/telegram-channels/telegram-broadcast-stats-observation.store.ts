import { Prisma, type TelegramChannelStatsSnapshot } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { normalizeTelegramChannelId } from '@api/telegram/shared/imports/telegram-post-url';
import { PrismaService } from '../../../prisma/prisma.service';
import { publicInfoObservationClock } from './telegram-public-info-observation';

export const broadcastStatsObservationClock = publicInfoObservationClock;

export type BroadcastStatsObservationPoint = {
  metric: string;
  series: string;
  seriesLabel: string;
  color: string | null;
  graphType: string;
  date: Date;
  value: number;
};

export type BroadcastStatsObservationInput = {
  workspaceId: string;
  channelId: string;
  expectedTelegramChatId: string | null;
  expectedUsername: string | null;
  account: {
    id: string;
    workspaceId: string;
    telegramUserId: string | null;
    updatedAt: Date;
  };
  observedAt: Date;
  available: boolean;
  rawStats: Prisma.InputJsonValue | null;
  normalizedStats: Prisma.InputJsonValue | null;
  availableFields: string[];
  warnings: string[];
  points: BroadcastStatsObservationPoint[];
  /** Legacy read quota metadata only; durable workers use their claim cooldown. */
  accountCooldownMs?: number;
  writeAttribution(tx: Prisma.TransactionClient): Promise<unknown>;
};

export type BroadcastStatsObservationAccepted = {
  accepted: true;
  available: boolean;
  snapshot: TelegramChannelStatsSnapshot | null;
  pointsUpserted: number;
  observedAt: Date;
};

export type BroadcastStatsObservationResult =
  | BroadcastStatsObservationAccepted
  | {
      accepted: false;
      reasonCode: 'STALE_OBSERVATION' | 'IDENTITY_CHANGED';
      snapshot: null;
      pointsUpserted: 0;
    };

export type BroadcastStatsObservationExecution = {
  assertLive(tx: Prisma.TransactionClient): Promise<unknown>;
  onCommitted(
    tx: Prisma.TransactionClient,
    result: BroadcastStatsObservationAccepted,
  ): Promise<void>;
};

export class BroadcastStatsObservationInvalid extends Error {}
class BroadcastStatsObservationSuperseded extends Error {}

// Telegram graph histories commonly contain thousands of points. Protect
// transaction memory/network without silently truncating statistical data.
// The count bound is on incoming rows (including duplicates); the JSON
// and point byte bounds cover UTF-8 logical payload, not downloaded media.
export const MAX_BROADCAST_STATS_OBSERVATION_POINTS = 25_000;
const MAX_JSON_BYTES = 8 * 1024 * 1024;
const MAX_POINT_BYTES = 12 * 1024 * 1024;
const POINT_CHUNK = 1_000;

type PointRow = Omit<BroadcastStatsObservationPoint, 'date'> & {
  id: string;
  date: string;
};

type PreparedObservation = {
  snapshotDate: string;
  rawJson: string;
  normalizedJson: string;
  points: PointRow[];
};

function rejected(
  reasonCode: 'STALE_OBSERVATION' | 'IDENTITY_CHANGED',
): BroadcastStatsObservationResult {
  return { accepted: false, reasonCode, snapshot: null, pointsUpserted: 0 };
}

function utcDay(date: Date) {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime()))
    throw new BroadcastStatsObservationInvalid(
      'Invalid broadcast statistics date',
    );
  const iso = date.toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso))
    throw new BroadcastStatsObservationInvalid(
      'Invalid broadcast statistics date',
    );
  return iso;
}

function requireText(value: unknown, maxBytes: number) {
  if (
    typeof value !== 'string' ||
    !value.length ||
    Buffer.byteLength(value, 'utf8') > maxBytes
  )
    throw new BroadcastStatsObservationInvalid(
      'Broadcast statistics metadata exceeds the supported limit',
    );
}

function prepare(input: BroadcastStatsObservationInput): PreparedObservation {
  const snapshotDate = utcDay(input.observedAt);
  if (input.availableFields.length > 128 || input.warnings.length > 64)
    throw new BroadcastStatsObservationInvalid(
      'Broadcast statistics metadata exceeds the supported limit',
    );
  for (const field of input.availableFields) requireText(field, 128);
  for (const warning of input.warnings) requireText(warning, 2048);
  if (
    input.accountCooldownMs !== undefined &&
    (input.available ||
      !Number.isSafeInteger(input.accountCooldownMs) ||
      input.accountCooldownMs <= 0)
  )
    throw new BroadcastStatsObservationInvalid(
      'Invalid broadcast statistics cooldown',
    );
  // Unavailable observations preserve the last known good snapshot and
  // all historical graph points. Do not materialize any graph data.
  if (!input.available)
    return { snapshotDate, rawJson: '', normalizedJson: '', points: [] };
  if (
    input.rawStats === null ||
    input.normalizedStats === null ||
    input.points.length > MAX_BROADCAST_STATS_OBSERVATION_POINTS
  )
    throw new BroadcastStatsObservationInvalid(
      'Broadcast statistics observation exceeds the supported point limit',
    );
  const rawJson = JSON.stringify(input.rawStats);
  const normalizedJson = JSON.stringify(input.normalizedStats);
  if (
    !rawJson ||
    !normalizedJson ||
    Buffer.byteLength(rawJson, 'utf8') +
      Buffer.byteLength(normalizedJson, 'utf8') >
      MAX_JSON_BYTES
  )
    throw new BroadcastStatsObservationInvalid(
      'Broadcast statistics observation exceeds the supported JSON limit',
    );
  const unique = new Map<string, PointRow>();
  for (const point of input.points) {
    requireText(point.metric, 128);
    requireText(point.series, 128);
    requireText(point.seriesLabel, 512);
    requireText(point.graphType, 64);
    if (point.color !== null) requireText(point.color, 64);
    if (!Number.isFinite(point.value))
      throw new BroadcastStatsObservationInvalid(
        'Invalid broadcast statistics point value',
      );
    const date = utcDay(point.date);
    // Preserve the old sequential upsert semantics for repeated series/day:
    // the last point in this same observation wins, then sort write keys.
    unique.set(JSON.stringify([point.metric, point.series, date]), {
      id: randomUUID(),
      metric: point.metric,
      series: point.series,
      seriesLabel: point.seriesLabel,
      graphType: point.graphType,
      color: point.color,
      date,
      value: point.value,
    });
  }
  const points = [...unique.entries()]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([, point]) => point);
  if (Buffer.byteLength(JSON.stringify(points), 'utf8') > MAX_POINT_BYTES)
    throw new BroadcastStatsObservationInvalid(
      'Broadcast statistics observation exceeds the supported point byte limit',
    );
  return { snapshotDate, rawJson, normalizedJson, points };
}

async function lockObservationScope(
  tx: Prisma.TransactionClient,
  input: BroadcastStatsObservationInput,
) {
  const [channel] = await tx.$queryRaw<
    { lastBroadcastStatsObservedAt: Date | null }[]
  >(Prisma.sql`
    SELECT "lastBroadcastStatsObservedAt" FROM "TelegramChannel"
    WHERE "id" = ${input.channelId} AND "workspaceId" = ${input.workspaceId}
      AND "isActive" = TRUE AND "archivedAt" IS NULL
      AND "telegramChatId" IS NOT DISTINCT FROM ${input.expectedTelegramChatId}
      ${input.expectedTelegramChatId === null ? Prisma.sql`AND "username" IS NOT DISTINCT FROM ${input.expectedUsername}` : Prisma.empty}
    FOR NO KEY UPDATE
  `);
  if (!channel) return null;
  const [account] = await tx.$queryRaw<
    { manualSyncRetryAfter: Date | null }[]
  >(Prisma.sql`
    SELECT "manualSyncRetryAfter" FROM "TelegramUserAccountIntegration"
    WHERE "id" = ${input.account.id} AND "workspaceId" = ${input.workspaceId}
      AND "isActive" = TRUE AND "status" = 'connected'
      AND "telegramUserId" IS NOT DISTINCT FROM ${input.account.telegramUserId}
      AND "updatedAt" = ${input.account.updatedAt}
    ${input.accountCooldownMs !== undefined ? Prisma.sql`FOR NO KEY UPDATE` : Prisma.sql`FOR SHARE`}
  `);
  if (!account) return null;
  return { channel, account };
}

async function persistSnapshot(
  tx: Prisma.TransactionClient,
  input: BroadcastStatsObservationInput,
  prepared: PreparedObservation,
): Promise<TelegramChannelStatsSnapshot> {
  const fields = JSON.stringify(input.availableFields);
  const warnings = JSON.stringify(input.warnings);
  const [row] = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO "TelegramChannelStatsSnapshot"
      ("id", "workspaceId", "telegramChannelId", "syncedAt", "snapshotDate", "rawStats", "normalizedStats", "availableFields", "warnings")
    VALUES
      (${randomUUID()}, ${input.workspaceId}, ${input.channelId}, ${input.observedAt}, ${prepared.snapshotDate}::date,
       ${prepared.rawJson}::jsonb, ${prepared.normalizedJson}::jsonb,
       ARRAY(SELECT jsonb_array_elements_text(${fields}::jsonb)),
       ARRAY(SELECT jsonb_array_elements_text(${warnings}::jsonb)))
    ON CONFLICT ("telegramChannelId", "snapshotDate") DO UPDATE
      SET "syncedAt" = EXCLUDED."syncedAt", "rawStats" = EXCLUDED."rawStats",
        "normalizedStats" = EXCLUDED."normalizedStats", "availableFields" = EXCLUDED."availableFields",
        "warnings" = EXCLUDED."warnings"
    WHERE "TelegramChannelStatsSnapshot"."workspaceId" = EXCLUDED."workspaceId"
      AND "TelegramChannelStatsSnapshot"."syncedAt" < EXCLUDED."syncedAt"
    RETURNING "id"
  `;
  if (!row) throw new BroadcastStatsObservationSuperseded();
  return tx.telegramChannelStatsSnapshot.findUniqueOrThrow({
    where: { id: row.id },
  });
}

async function persistPoints(
  tx: Prisma.TransactionClient,
  input: BroadcastStatsObservationInput,
  points: PointRow[],
  now: Date,
): Promise<number> {
  let written = 0;
  for (let offset = 0; offset < points.length; offset += POINT_CHUNK) {
    // Use a bounded set-based UPSERT instead of one statement per point.
    // Independently require freshness of every point, including legacy
    // rows from partially persisted historical observations.
    written += await tx.$executeRaw`
      INSERT INTO "TelegramChannelStatsPoint"
        ("id", "workspaceId", "telegramChannelId", "metric", "series", "seriesLabel", "color",
         "graphType", "date", "value", "latestSyncedAt", "updatedAt")
      SELECT point."id", ${input.workspaceId}, ${input.channelId}, point."metric", point."series",
        point."seriesLabel", point."color", point."graphType", point."date"::date,
        point."value", ${input.observedAt}, ${now}
      FROM jsonb_to_recordset(${JSON.stringify(points.slice(offset, offset + POINT_CHUNK))}::jsonb)
        AS point("id" text, "metric" text, "series" text, "seriesLabel" text, "color" text,
                 "graphType" text, "date" text, "value" double precision)
      ON CONFLICT ("telegramChannelId", "metric", "series", "date") DO UPDATE
        SET "seriesLabel" = EXCLUDED."seriesLabel", "color" = EXCLUDED."color",
          "graphType" = EXCLUDED."graphType", "value" = EXCLUDED."value",
          "latestSyncedAt" = EXCLUDED."latestSyncedAt", "updatedAt" = EXCLUDED."updatedAt"
      WHERE "TelegramChannelStatsPoint"."workspaceId" = EXCLUDED."workspaceId"
        AND "TelegramChannelStatsPoint"."latestSyncedAt" < EXCLUDED."latestSyncedAt"
    `;
  }
  return written;
}

export async function persistBroadcastStatsObservation(
  prisma: PrismaService,
  input: BroadcastStatsObservationInput,
  execution?: BroadcastStatsObservationExecution,
): Promise<BroadcastStatsObservationResult> {
  if (execution && input.accountCooldownMs !== undefined)
    throw new BroadcastStatsObservationInvalid(
      'Durable observations must persist account cooldown through the claim guard',
    );
  const canonicalChatId = normalizeTelegramChannelId(
    input.expectedTelegramChatId,
  );
  const validChatId = Boolean(
    canonicalChatId && /^[1-9]\d*$/.test(canonicalChatId),
  );
  if (
    input.account.workspaceId !== input.workspaceId ||
    (input.expectedTelegramChatId !== null && !validChatId) ||
    (!validChatId && (execution || !input.expectedUsername?.trim())) ||
    (input.account.telegramUserId !== null &&
      !/^[1-9]\d*$/.test(input.account.telegramUserId)) ||
    ((execution || input.accountCooldownMs !== undefined) &&
      !input.account.telegramUserId)
  )
    return rejected('IDENTITY_CHANGED');
  const prepared = prepare(input);

  try {
    return await prisma.$transaction(
      async (tx) => {
        if (execution) await execution.assertLive(tx);
        const locked = await lockObservationScope(tx, input);
        if (!locked) return rejected('IDENTITY_CHANGED');
        const now = await broadcastStatsObservationClock(tx);
        if (input.observedAt > now)
          throw new BroadcastStatsObservationInvalid(
            'Broadcast statistics observation is in the future',
          );
        // A late provider FloodWait is still current *account* quota
        // evidence, even when another account's newer channel observation
        // won the statistics projection. Persist it under the exact locked
        // account version before deciding channel freshness. No stale
        // statistics or attribution may be written below.
        if (input.accountCooldownMs !== undefined) {
          const until = new Date(now.getTime() + input.accountCooldownMs);
          if (!Number.isFinite(until.getTime()))
            throw new BroadcastStatsObservationInvalid(
              'Invalid broadcast statistics cooldown',
            );
          if (
            !locked.account.manualSyncRetryAfter ||
            locked.account.manualSyncRetryAfter < until
          ) {
            await tx.$executeRaw`
              UPDATE "TelegramUserAccountIntegration" SET "manualSyncRetryAfter" = ${until}
              WHERE "id" = ${input.account.id} AND "workspaceId" = ${input.workspaceId}
            `;
          }
        }
        // Global freshness survives a midnight crossing and old snapshot
        // rows created before the marker migration. Newer unavailable
        // observations also fence late successful observations.
        const previous = await tx.telegramChannelStatsSnapshot.findFirst({
          where: {
            workspaceId: input.workspaceId,
            telegramChannelId: input.channelId,
          },
          orderBy: { syncedAt: 'desc' },
          select: { syncedAt: true },
        });
        if (
          (locked.channel.lastBroadcastStatsObservedAt &&
            locked.channel.lastBroadcastStatsObservedAt >= input.observedAt) ||
          (previous && previous.syncedAt >= input.observedAt)
        )
          return rejected('STALE_OBSERVATION');

        // Raw marker write deliberately does not perturb channel updatedAt:
        // public-info and interactive editing keep their own version boundary.
        await tx.$executeRaw`
        UPDATE "TelegramChannel" SET "lastBroadcastStatsObservedAt" = ${input.observedAt}
        WHERE "id" = ${input.channelId} AND "workspaceId" = ${input.workspaceId}
      `;
        const result: BroadcastStatsObservationAccepted = {
          accepted: true,
          available: input.available,
          observedAt: input.observedAt,
          snapshot: input.available
            ? await persistSnapshot(tx, input, prepared)
            : null,
          pointsUpserted: input.available
            ? await persistPoints(tx, input, prepared.points, now)
            : 0,
        };
        await input.writeAttribution(tx);
        await execution?.onCommitted(tx, result);
        return result;
      },
      { timeout: 30_000, maxWait: 5_000 },
    );
  } catch (error) {
    if (error instanceof BroadcastStatsObservationSuperseded)
      return rejected('STALE_OBSERVATION');
    throw error;
  }
}
