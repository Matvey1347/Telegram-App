import type { DbDueSample } from '../../../common/db-due-sample';
import { randomUUID } from 'node:crypto';
import {
  Prisma,
  type TelegramDraftImportOperation as DraftImportRow,
} from '@prisma/client';
import type {
  TelegramDraftImportItem,
  TelegramDraftImportOperation,
} from '@telegram-system/shared';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';

import {
  IMPORT_OPERATION_HISTORY_LIMIT,
  readTelegramImportClock,
  telegramImportPruneBefore,
} from './telegram-import-operation-time';

export const DRAFT_IMPORT_HISTORY_LIMIT = IMPORT_OPERATION_HISTORY_LIMIT;
export const draftImportClock = readTelegramImportClock;
export const DRAFT_IMPORT_MAX_ATTEMPTS = 3;
export const DRAFT_IMPORT_ACTIVE = ['PENDING', 'RUNNING'] as const;
const TERMINAL = ['SUCCESS', 'PARTIAL', 'FAILED', 'CANCELLED'] as const;
const CLAIM_MS = 30_000;

export type DraftImportScope = Pick<
  DraftImportRow,
  'workspaceId' | 'channelId' | 'actorUserId'
>;
export type DraftImportClaim = DraftImportScope &
  Pick<
    DraftImportRow,
    'id' | 'total' | 'cursor' | 'items' | 'claimToken' | 'attempts'
  > & {
    item: Prisma.JsonValue;
  };
type DraftImportStatusRow = Pick<
  DraftImportRow,
  | 'id'
  | 'manifestHash'
  | 'status'
  | 'total'
  | 'cursor'
  | 'items'
  | 'createdAt'
  | 'updatedAt'
>;
export const draftImportStatusSelect = {
  id: true,
  manifestHash: true,
  status: true,
  total: true,
  cursor: true,
  items: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.TelegramDraftImportOperationSelect;

export class DraftImportClaimLost extends Error {}
export class DraftImportAccessRevoked extends Error {}

export function draftImportScope(row: DraftImportScope): DraftImportScope {
  const { workspaceId, channelId, actorUserId } = row;
  return { workspaceId, channelId, actorUserId };
}

export function draftImportStatus(
  row: DraftImportStatusRow,
): TelegramDraftImportOperation {
  return {
    id: row.id,
    manifestHash: row.manifestHash,
    status: row.status,
    total: row.total,
    completed: row.cursor,
    items: draftImportItems(row.items),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function draftImportItems(items: Prisma.JsonValue) {
  return items as unknown as TelegramDraftImportItem[];
}

export function lockDraftImportScope(
  tx: Prisma.TransactionClient,
  scope: DraftImportScope,
) {
  return acquirePostgresTransactionLock(
    tx,
    `telegram-draft-import:${JSON.stringify([scope.workspaceId, scope.channelId, scope.actorUserId])}`,
  );
}

export async function pruneDraftImportHistory(
  tx: Prisma.TransactionClient,
  scope: DraftImportScope,
  now: Date,
) {
  const completed = { ...scope, status: { in: [...TERMINAL] } };
  const pruneBefore = telegramImportPruneBefore(now);
  const old = { ...completed, updatedAt: { lt: pruneBefore } };
  const eligible = await tx.telegramDraftImportOperation.findFirst({
    where: old,
    orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  });
  if (!eligible) return;
  const latest = await tx.telegramDraftImportOperation.findMany({
    where: completed,
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    take: DRAFT_IMPORT_HISTORY_LIMIT,
    select: { id: true },
  });
  const stale = await tx.telegramDraftImportOperation.findMany({
    where: { ...old, id: { notIn: latest.map((row) => row.id) } },
    orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
    take: DRAFT_IMPORT_HISTORY_LIMIT,
    select: { id: true },
  });
  if (stale.length)
    await tx.telegramDraftImportOperation.deleteMany({
      where: { ...old, id: { in: stale.map((row) => row.id) } },
    });
}

function dueCandidate(
  status: (typeof DRAFT_IMPORT_ACTIVE)[number],
  claim: boolean,
) {
  // The leading status column makes each candidate scan use the due index.
  return Prisma.sql`
    SELECT "id", "dueAt" FROM "TelegramDraftImportOperation"
    WHERE "status" = ${status}::"TelegramDraftImportOperationStatus"
      AND "dueAt" IS NOT NULL
      ${claim ? Prisma.sql`AND "dueAt" <= (statement_timestamp() AT TIME ZONE 'UTC')` : Prisma.empty}
    ORDER BY "dueAt", "id" LIMIT 1
    ${claim ? Prisma.sql`FOR UPDATE SKIP LOCKED` : Prisma.empty}
  `;
}

export async function nextDraftImportDue(prisma: Prisma.TransactionClient) {
  const [row] = await prisma.$queryRaw<DbDueSample[]>(Prisma.sql`
    SELECT "dueAt", clock_timestamp() AT TIME ZONE 'UTC' AS "dbNow" FROM (
      (${dueCandidate('PENDING', false)}) UNION ALL (${dueCandidate('RUNNING', false)})
    ) candidate
    ORDER BY "dueAt", "id" LIMIT 1
  `);
  return row ?? null;
}

export async function claimDraftImportItem(prisma: Prisma.TransactionClient) {
  const [row] = await prisma.$queryRaw<DraftImportClaim[]>(Prisma.sql`
    WITH pending AS (${dueCandidate('PENDING', true)}),
    interrupted AS (${dueCandidate('RUNNING', true)}),
    candidate AS (
      SELECT "id" FROM (SELECT * FROM pending UNION ALL SELECT * FROM interrupted) ready
      ORDER BY "dueAt", "id" LIMIT 1
    )
    UPDATE "TelegramDraftImportOperation" AS operation
    SET "status" = 'RUNNING',
        "claimToken" = ${randomUUID()},
        "dueAt" = (clock_timestamp() AT TIME ZONE 'UTC') + ${CLAIM_MS}::double precision * INTERVAL '1 millisecond',
        "attempts" = operation."attempts" + 1,
        "updatedAt" = clock_timestamp() AT TIME ZONE 'UTC'
    FROM candidate
    WHERE operation."id" = candidate."id"
    RETURNING operation."id", operation."workspaceId", operation."channelId",
              operation."actorUserId", operation."total", operation."cursor",
              operation."items", operation."claimToken", operation."attempts",
              COALESCE(operation."manifest" -> 'stages' -> operation."cursor", operation."manifest" -> 'posts' -> operation."cursor") AS item
  `);
  return row ?? null;
}

async function lockDraftImportClaim(
  tx: Prisma.TransactionClient,
  row: DraftImportClaim,
) {
  const [claim] = await tx.$queryRaw<{ dueAt: Date | null }[]>`
    SELECT "dueAt" FROM "TelegramDraftImportOperation"
    WHERE "id" = ${row.id} AND "workspaceId" = ${row.workspaceId}
      AND "channelId" = ${row.channelId} AND "actorUserId" = ${row.actorUserId}
      AND "status" = 'RUNNING' AND "claimToken" = ${row.claimToken} AND "cursor" = ${row.cursor}
    FOR UPDATE
  `;
  return claim?.dueAt ?? null;
}

export async function assertDraftImportAccess(
  tx: Prisma.TransactionClient,
  scope: DraftImportScope,
) {
  const membership = await tx.$queryRaw<{ id: string }[]>`
    SELECT c."id" FROM "TelegramChannel" c
    JOIN "WorkspaceMember" member ON member."workspaceId" = c."workspaceId"
    WHERE c."id" = ${scope.channelId} AND c."workspaceId" = ${scope.workspaceId}
      AND c."isActive" AND c."archivedAt" IS NULL
      AND member."userId" = ${scope.actorUserId}
    FOR SHARE OF c, member
  `;
  if (!membership.length) throw new DraftImportAccessRevoked();
}

export async function checkpointDraftImportItem(
  tx: Prisma.TransactionClient,
  row: DraftImportClaim,
  outcome: TelegramDraftImportItem | { retryAfterMs: number },
) {
  const scope = draftImportScope(row);
  const nextCursor = row.cursor + 1;
  const terminal = !('retryAfterMs' in outcome) && nextCursor === row.total;
  if (terminal) await lockDraftImportScope(tx, scope);
  const expiresAt = await lockDraftImportClaim(tx, row);
  if (!expiresAt) throw new DraftImportClaimLost();
  if ('status' in outcome && outcome.status !== 'FAILED')
    await assertDraftImportAccess(tx, scope);
  const now = await draftImportClock(tx);
  if (expiresAt <= now) throw new DraftImportClaimLost();
  const where = {
    ...scope,
    id: row.id,
    status: 'RUNNING' as const,
    cursor: row.cursor,
    claimToken: row.claimToken,
    dueAt: { gt: now },
  };
  if ('retryAfterMs' in outcome) {
    const updated = await tx.telegramDraftImportOperation.updateMany({
      where,
      data: {
        status: 'PENDING',
        claimToken: null,
        dueAt: new Date(now.getTime() + outcome.retryAfterMs),
        updatedAt: now,
      },
    });
    if (updated.count !== 1) throw new DraftImportClaimLost();
    return;
  }

  const items = [...draftImportItems(row.items), outcome];
  const created = items.filter((item) => item.status !== 'FAILED').length;
  const updated = await tx.telegramDraftImportOperation.updateMany({
    where,
    data: {
      cursor: nextCursor,
      items,
      status: terminal
        ? created === row.total
          ? 'SUCCESS'
          : created
            ? 'PARTIAL'
            : 'FAILED'
        : 'PENDING',
      claimToken: null,
      attempts: 0,
      dueAt: terminal ? null : now,
      updatedAt: now,
      ...(terminal && { manifest: Prisma.JsonNull }),
    },
  });
  if (updated.count !== 1) throw new DraftImportClaimLost();
  if (terminal) await pruneDraftImportHistory(tx, scope, now);
}
