import type { DbDueSample } from '../../../common/db-due-sample';
import { randomUUID } from 'node:crypto';
import {
  Prisma,
  type TelegramPublicChannelImportOperation as ImportRow,
} from '@prisma/client';
import type {
  TelegramPublicChannelImportItem,
  TelegramPublicChannelImportOperation,
} from '@telegram-system/shared';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import {
  IMPORT_OPERATION_HISTORY_LIMIT,
  readTelegramImportClock,
  telegramImportPruneBefore,
} from './telegram-import-operation-time';

export const PUBLIC_CHANNEL_IMPORT_ACTIVE = ['PENDING', 'RUNNING'] as const;
export const PUBLIC_CHANNEL_IMPORT_ATTEMPTS = 3;
const TERMINAL = ['SUCCESS', 'PARTIAL', 'FAILED', 'CANCELLED'] as const;
const CLAIM_MS = 120_000;

export const INITIAL_IMPORT_SYNC_STAGES = [
  'INVITES',
  'HISTORY',
  'METRICS',
  'OLDER_METRICS',
  'BROADCAST_STATS',
] as const;
export type InitialImportSyncStage =
  (typeof INITIAL_IMPORT_SYNC_STAGES)[number];
export type PublicImportInitialSync =
  | { stage: 'IMPORT' }
  | {
      stage: InitialImportSyncStage;
      input: string;
      channelId: string;
      accountId: string;
      telegramUserId: string | null;
      telegramChatId: string;
      metricsProcessed?: number;
      historyProcessed?: number;
      invitesProcessed?: number;
      metricsPartial?: boolean;
      invitesPartial?: boolean;
      invitesCompleted?: boolean;
      postsFrom?: string | null;
      inviteLinksCreatedFrom?: string | null;
      failedStages?: InitialImportSyncStage[];
    };

export function readPublicImportInitialSync(
  value: Prisma.JsonValue | undefined,
): PublicImportInitialSync | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (value.stage === 'IMPORT') return { stage: 'IMPORT' };
  if (
    !INITIAL_IMPORT_SYNC_STAGES.includes(
      value.stage as InitialImportSyncStage,
    ) ||
    typeof value.input !== 'string' ||
    typeof value.channelId !== 'string' ||
    typeof value.accountId !== 'string' ||
    typeof value.telegramChatId !== 'string'
  )
    return null;
  return {
    stage: value.stage as InitialImportSyncStage,
    input: value.input,
    channelId: value.channelId,
    accountId: value.accountId,
    telegramChatId: value.telegramChatId,
    ...(typeof value.metricsProcessed === 'number' && {
      metricsProcessed: value.metricsProcessed,
    }),
    ...(value.metricsPartial === true && { metricsPartial: true }),
    ...(value.invitesPartial === true && { invitesPartial: true }),
    ...(value.invitesCompleted === true && { invitesCompleted: true }),
    ...(typeof value.historyProcessed === 'number' && {
      historyProcessed: value.historyProcessed,
    }),
    ...(typeof value.invitesProcessed === 'number' && {
      invitesProcessed: value.invitesProcessed,
    }),
    ...((value.postsFrom === null ||
      (typeof value.postsFrom === 'string' &&
        Number.isFinite(Date.parse(value.postsFrom)))) && {
      postsFrom: value.postsFrom,
    }),
    ...((value.inviteLinksCreatedFrom === null ||
      (typeof value.inviteLinksCreatedFrom === 'string' &&
        Number.isFinite(Date.parse(value.inviteLinksCreatedFrom)))) && {
      inviteLinksCreatedFrom: value.inviteLinksCreatedFrom,
    }),
    ...(Array.isArray(value.failedStages) && {
      failedStages: INITIAL_IMPORT_SYNC_STAGES.filter((stage) =>
        (value.failedStages as Prisma.JsonArray).includes(stage),
      ),
    }),
    telegramUserId:
      typeof value.telegramUserId === 'string' ? value.telegramUserId : null,
  };
}

export function currentPublicInitialStage(
  state: Exclude<PublicImportInitialSync, { stage: 'IMPORT' }>,
): InitialImportSyncStage {
  return state.stage === 'HISTORY' && !state.invitesCompleted
    ? 'INVITES'
    : state.stage;
}
export function nextPublicInitialStage(stage: InitialImportSyncStage) {
  return INITIAL_IMPORT_SYNC_STAGES[
    INITIAL_IMPORT_SYNC_STAGES.indexOf(stage) + 1
  ];
}
export function hasPartialInitialSync(
  state: Exclude<PublicImportInitialSync, { stage: 'IMPORT' }>,
) {
  return Boolean(
    state.metricsPartial || state.invitesPartial || state.failedStages?.length,
  );
}

export type PublicChannelImportScope = Pick<
  ImportRow,
  'workspaceId' | 'actorUserId'
>;
export type PublicChannelImportClaim = PublicChannelImportScope &
  Pick<
    ImportRow,
    | 'id'
    | 'total'
    | 'cursor'
    | 'items'
    | 'claimToken'
    | 'attempts'
    | 'initialSync'
  > & {
    input: string;
  };
export const publicChannelImportStatusSelect = {
  id: true,
  inputHash: true,
  status: true,
  total: true,
  cursor: true,
  items: true,
  initialSync: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.TelegramPublicChannelImportOperationSelect;

export class PublicChannelImportClaimLost extends Error {}
export class PublicChannelImportAccessRevoked extends Error {}

function importItems(items: Prisma.JsonValue) {
  return items as unknown as TelegramPublicChannelImportItem[];
}

export function publicChannelImportStatus(
  row: Prisma.TelegramPublicChannelImportOperationGetPayload<{
    select: typeof publicChannelImportStatusSelect;
  }>,
): TelegramPublicChannelImportOperation {
  const initialSync = readPublicImportInitialSync(row.initialSync);
  return {
    id: row.id,
    status: row.status,
    total: row.total,
    completed: row.cursor,
    items: importItems(row.items),
    ...(initialSync &&
      initialSync.stage !== 'IMPORT' && {
        initialSync: {
          channelId: initialSync.channelId,
          stage: currentPublicInitialStage(initialSync),
          ...(initialSync.metricsProcessed !== undefined && {
            metricsProcessed: initialSync.metricsProcessed,
          }),
          ...(initialSync.historyProcessed !== undefined && {
            historyProcessed: initialSync.historyProcessed,
          }),
          ...(initialSync.invitesProcessed !== undefined && {
            invitesProcessed: initialSync.invitesProcessed,
          }),
        },
      }),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function lockPublicChannelImportScope(
  tx: Prisma.TransactionClient,
  scope: PublicChannelImportScope,
) {
  return acquirePostgresTransactionLock(
    tx,
    `telegram-public-channel-import:${JSON.stringify([scope.workspaceId, scope.actorUserId])}`,
  );
}

export async function assertPublicChannelImportMembership(
  tx: Prisma.TransactionClient,
  scope: PublicChannelImportScope,
) {
  const member = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "WorkspaceMember"
    WHERE "workspaceId" = ${scope.workspaceId} AND "userId" = ${scope.actorUserId}
    FOR SHARE
  `;
  if (!member.length) throw new PublicChannelImportAccessRevoked();
}

export async function prunePublicChannelImportHistory(
  tx: Prisma.TransactionClient,
  scope: PublicChannelImportScope,
  now: Date,
) {
  const completed = {
    ...scope,
    mixedImportId: null,
    status: { in: [...TERMINAL] },
  };
  const old = {
    ...completed,
    updatedAt: { lt: telegramImportPruneBefore(now) },
  };
  const eligible = await tx.telegramPublicChannelImportOperation.findFirst({
    where: old,
    orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  });
  if (!eligible) return;
  const protectedRows = await tx.telegramPublicChannelImportOperation.findMany({
    where: completed,
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    take: IMPORT_OPERATION_HISTORY_LIMIT,
    select: { id: true },
  });
  const stale = await tx.telegramPublicChannelImportOperation.findMany({
    where: { ...old, id: { notIn: protectedRows.map((row) => row.id) } },
    orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
    take: IMPORT_OPERATION_HISTORY_LIMIT,
    select: { id: true },
  });
  if (stale.length)
    await tx.telegramPublicChannelImportOperation.deleteMany({
      where: { ...old, id: { in: stale.map((row) => row.id) } },
    });
}

function dueCandidate(
  status: (typeof PUBLIC_CHANNEL_IMPORT_ACTIVE)[number],
  claim: boolean,
) {
  return Prisma.sql`
    SELECT "id", "dueAt" FROM "TelegramPublicChannelImportOperation"
    WHERE "status" = ${status}::"TelegramPublicChannelImportStatus"
      AND "dueAt" IS NOT NULL
      ${claim ? Prisma.sql`AND "dueAt" <= (statement_timestamp() AT TIME ZONE 'UTC')` : Prisma.empty}
    ORDER BY "dueAt", "id" LIMIT 1
    ${claim ? Prisma.sql`FOR UPDATE SKIP LOCKED` : Prisma.empty}
  `;
}

export async function nextPublicChannelImportDue(
  prisma: Prisma.TransactionClient,
) {
  const [row] = await prisma.$queryRaw<DbDueSample[]>(Prisma.sql`
    SELECT "dueAt", clock_timestamp() AT TIME ZONE 'UTC' AS "dbNow" FROM (
      (${dueCandidate('PENDING', false)}) UNION ALL (${dueCandidate('RUNNING', false)})
    ) candidate
    ORDER BY "dueAt", "id" LIMIT 1
  `);
  return row ?? null;
}

export async function claimPublicChannelImport(
  prisma: Prisma.TransactionClient,
) {
  const [row] = await prisma.$queryRaw<PublicChannelImportClaim[]>(Prisma.sql`
    WITH pending AS (${dueCandidate('PENDING', true)}),
    interrupted AS (${dueCandidate('RUNNING', true)}),
    candidate AS (
      SELECT "id" FROM (SELECT * FROM pending UNION ALL SELECT * FROM interrupted) ready
      ORDER BY "dueAt", "id" LIMIT 1
    )
    UPDATE "TelegramPublicChannelImportOperation" AS operation
    SET "status" = 'RUNNING', "claimToken" = ${randomUUID()},
        "dueAt" = (clock_timestamp() AT TIME ZONE 'UTC') + ${CLAIM_MS}::double precision * INTERVAL '1 millisecond',
        "attempts" = operation."attempts" + 1,
        "updatedAt" = clock_timestamp() AT TIME ZONE 'UTC'
    FROM candidate
    WHERE operation."id" = candidate."id"
    RETURNING operation."id", operation."workspaceId", operation."actorUserId",
              operation."total", operation."cursor", operation."items",
              operation."claimToken", operation."attempts", operation."initialSync",
              operation."inputs"[operation."cursor" + 1] AS input
  `);
  return row ?? null;
}

function claimFilter(row: PublicChannelImportClaim) {
  return Prisma.sql`
    "id" = ${row.id} AND "workspaceId" = ${row.workspaceId} AND "actorUserId" = ${row.actorUserId}
    AND "status" = 'RUNNING' AND "claimToken" = ${row.claimToken} AND "cursor" = ${row.cursor}
  `;
}

export async function checkPublicChannelImportLookup(
  prisma: Prisma.TransactionClient,
  row: PublicChannelImportClaim,
) {
  const [claim] = await prisma.$queryRaw<{ member: boolean }[]>(Prisma.sql`
    SELECT EXISTS (
      SELECT 1 FROM "WorkspaceMember"
      WHERE "workspaceId" = ${row.workspaceId} AND "userId" = ${row.actorUserId}
    ) AS member
    FROM "TelegramPublicChannelImportOperation"
    WHERE ${claimFilter(row)} AND "dueAt" > (clock_timestamp() AT TIME ZONE 'UTC')
  `);
  if (!claim) throw new PublicChannelImportClaimLost();
  if (!claim.member) throw new PublicChannelImportAccessRevoked();
}

export async function assertLivePublicChannelImport(
  tx: Prisma.TransactionClient,
  row: PublicChannelImportClaim,
  checkMembership: boolean,
) {
  const [claim] = await tx.$queryRaw<{ dueAt: Date | null }[]>(Prisma.sql`
    SELECT "dueAt" FROM "TelegramPublicChannelImportOperation"
    WHERE ${claimFilter(row)} FOR UPDATE
  `);
  if (!claim?.dueAt) throw new PublicChannelImportClaimLost();
  if (checkMembership) await assertPublicChannelImportMembership(tx, row);
  const now = await readTelegramImportClock(tx);
  if (claim.dueAt <= now) throw new PublicChannelImportClaimLost();
  return now;
}

export async function checkpointPublicChannelImport(
  tx: Prisma.TransactionClient,
  row: PublicChannelImportClaim,
  outcome:
    | TelegramPublicChannelImportItem
    | {
        retryAfterMs: number;
        retryAt?: Date;
        refundAttempt?: boolean;
      },
) {
  const scope = { workspaceId: row.workspaceId, actorUserId: row.actorUserId };
  const nextCursor = row.cursor + 1;
  const terminal = !('retryAfterMs' in outcome) && nextCursor === row.total;
  if (terminal) await lockPublicChannelImportScope(tx, scope);
  const now = await assertLivePublicChannelImport(
    tx,
    row,
    'status' in outcome &&
      outcome.status === 'IMPORTED' &&
      outcome.initialSync !== 'FAILED',
  );
  const where = {
    ...scope,
    id: row.id,
    status: 'RUNNING' as const,
    cursor: row.cursor,
    claimToken: row.claimToken,
    dueAt: { gt: now },
  };
  if ('retryAfterMs' in outcome) {
    const updated = await tx.telegramPublicChannelImportOperation.updateMany({
      where,
      data: {
        status: 'PENDING',
        claimToken: null,
        dueAt: new Date(
          Math.max(
            now.getTime() + outcome.retryAfterMs,
            outcome.retryAt?.getTime() ?? 0,
          ),
        ),
        ...(outcome.refundAttempt && { attempts: { decrement: 1 } }),
        updatedAt: now,
      },
    });
    if (updated.count !== 1) throw new PublicChannelImportClaimLost();
    return;
  }
  const items = [...importItems(row.items), outcome];
  const imported = items.filter((item) => item.status === 'IMPORTED').length;
  const fullyImported = items.filter(
    (item) =>
      item.status === 'IMPORTED' &&
      (!item.initialSync || item.initialSync === 'SUCCESS'),
  ).length;
  const updated = await tx.telegramPublicChannelImportOperation.updateMany({
    where,
    data: {
      cursor: nextCursor,
      items,
      status: terminal
        ? fullyImported === row.total
          ? 'SUCCESS'
          : imported
            ? 'PARTIAL'
            : 'FAILED'
        : 'PENDING',
      claimToken: null,
      attempts: 0,
      dueAt: terminal ? null : now,
      updatedAt: now,
      ...(terminal && { inputs: [] }),
      ...(terminal && row.initialSync && { initialSync: Prisma.DbNull }),
    },
  });
  if (updated.count !== 1) throw new PublicChannelImportClaimLost();
  if (terminal) await prunePublicChannelImportHistory(tx, scope, now);
}

export async function checkpointPublicInitialSyncProgress(
  tx: Prisma.TransactionClient,
  row: PublicChannelImportClaim,
  state: Exclude<PublicImportInitialSync, { stage: 'IMPORT' }>,
  progress: Pick<
    Exclude<PublicImportInitialSync, { stage: 'IMPORT' }>,
    'metricsProcessed' | 'historyProcessed' | 'invitesProcessed'
  >,
) {
  const now = await assertLivePublicChannelImport(tx, row, true);
  const changed = await tx.telegramPublicChannelImportOperation.updateMany({
    where: {
      id: row.id,
      workspaceId: row.workspaceId,
      actorUserId: row.actorUserId,
      status: 'RUNNING',
      claimToken: row.claimToken,
      dueAt: { gt: now },
    },
    data: {
      initialSync: { ...state, ...progress },
      updatedAt: now,
    },
  });
  if (changed.count !== 1) throw new PublicChannelImportClaimLost();
}

export async function advancePublicInitialSync(
  tx: Prisma.TransactionClient,
  row: PublicChannelImportClaim,
  next: Exclude<PublicImportInitialSync, { stage: 'IMPORT' }>,
) {
  const now = await assertLivePublicChannelImport(tx, row, true);
  const changed = await tx.telegramPublicChannelImportOperation.updateMany({
    where: {
      id: row.id,
      workspaceId: row.workspaceId,
      actorUserId: row.actorUserId,
      status: 'RUNNING',
      cursor: row.cursor,
      claimToken: row.claimToken,
      dueAt: { gt: now },
    },
    data: {
      initialSync: next,
      status: 'PENDING',
      attempts: 0,
      claimToken: null,
      dueAt: now,
      updatedAt: now,
    },
  });
  if (changed.count !== 1) throw new PublicChannelImportClaimLost();
}

export async function assertPublicInitialSyncSource(
  tx: Prisma.TransactionClient,
  scope: PublicChannelImportScope,
  state: Exclude<PublicImportInitialSync, { stage: 'IMPORT' }>,
  nowait = false,
) {
  const [source] = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT channel.id
    FROM "TelegramChannel" channel
    JOIN "TelegramChannelSourceAccess" access
      ON access."channelId" = channel.id AND access."workspaceId" = channel."workspaceId"
    JOIN "TelegramUserAccountIntegration" account
      ON account.id = access."sourceId" AND account."workspaceId" = channel."workspaceId"
    WHERE channel.id = ${state.channelId} AND channel."workspaceId" = ${scope.workspaceId}
      AND channel."telegramChatId" = ${state.telegramChatId} AND channel."isActive" AND channel."archivedAt" IS NULL
      AND access."sourceType" = 'MTPROTO' AND account.id = ${state.accountId}
      AND account."isActive" AND account.status = 'connected'
      AND account."telegramUserId" IS NOT DISTINCT FROM ${state.telegramUserId}
    FOR SHARE OF channel, access, account ${nowait ? Prisma.sql`NOWAIT` : Prisma.empty}`;
  if (!source) throw new PublicChannelImportAccessRevoked();
}
