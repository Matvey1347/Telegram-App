import { Prisma } from '@prisma/client';

export const INITIAL_IMPORT_SYNC_STAGES = [
  'INVITES',
  'HISTORY',
  'METRICS',
  'OLDER_METRICS',
  'BROADCAST_STATS',
] as const;
export type InitialImportSyncStage =
  (typeof INITIAL_IMPORT_SYNC_STAGES)[number];
export type InitialChannelImportState = {
  stage: InitialImportSyncStage;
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

export function readInitialChannelImportState(
  value: Prisma.JsonValue | undefined,
): InitialChannelImportState | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (
    !INITIAL_IMPORT_SYNC_STAGES.includes(
      value.stage as InitialImportSyncStage,
    ) ||
    typeof value.channelId !== 'string' ||
    typeof value.accountId !== 'string' ||
    typeof value.telegramChatId !== 'string'
  )
    return null;
  return {
    stage: value.stage as InitialImportSyncStage,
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

export function currentInitialImportStage(
  state: InitialChannelImportState,
): InitialImportSyncStage {
  return state.stage === 'HISTORY' && !state.invitesCompleted
    ? 'INVITES'
    : state.stage;
}
export function nextInitialImportStage(stage: InitialImportSyncStage) {
  return INITIAL_IMPORT_SYNC_STAGES[
    INITIAL_IMPORT_SYNC_STAGES.indexOf(stage) + 1
  ];
}
export function hasPartialInitialSync(state: InitialChannelImportState) {
  return Boolean(
    state.metricsPartial || state.invitesPartial || state.failedStages?.length,
  );
}

export async function hasInitialImportSource(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  state: InitialChannelImportState,
  nowait = false,
) {
  const [source] = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT channel.id
    FROM "TelegramChannel" channel
    JOIN "TelegramChannelSourceAccess" access
      ON access."channelId" = channel.id AND access."workspaceId" = channel."workspaceId"
    JOIN "TelegramUserAccountIntegration" account
      ON account.id = access."sourceId" AND account."workspaceId" = channel."workspaceId"
    WHERE channel.id = ${state.channelId} AND channel."workspaceId" = ${workspaceId}
      AND channel."telegramChatId" = ${state.telegramChatId} AND channel."isActive" AND channel."archivedAt" IS NULL
      AND access."sourceType" = 'MTPROTO' AND account.id = ${state.accountId}
      AND account."isActive" AND account.status = 'connected'
      AND account."telegramUserId" IS NOT DISTINCT FROM ${state.telegramUserId}
    FOR SHARE OF channel, access, account ${nowait ? Prisma.sql`NOWAIT` : Prisma.empty}`;
  return Boolean(source);
}
