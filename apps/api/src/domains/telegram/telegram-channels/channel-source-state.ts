import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import type { SyncStepResult } from '@telegram-system/shared';
import { Logger } from '@nestjs/common';

export type SourceResult = { source: string; status: 'success' | 'error'; errorCode: string | null };

export function sourceFailureCode(error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : '';
  return message.match(/\b(?:CHANNEL_PRIVATE|CHAT_ADMIN_REQUIRED|AUTH_KEY_UNREGISTERED|FLOOD_WAIT_\d+)\b/)?.[0] ?? fallback;
}

export async function trackChannelSource<T>(db: PrismaService, workspaceId: string, channelId: string,
  source: string, code: string, work: () => Promise<T>, available: (result: T) => boolean = () => true): Promise<T> {
  const save = async (result: SourceResult) => {
    try { await recordChannelSourceResults(db, workspaceId, channelId, [result]); }
    catch { Logger.warn('Could not record channel source state', 'ChannelSourceState'); }
  };
  let value: T;
  try { value = await work(); }
  catch (error) { await save({ source, status: 'error', errorCode: sourceFailureCode(error, `${code}_FAILED`) }); throw error; }
  const success = available(value);
  await save({ source, status: success ? 'success' : 'error', errorCode: success ? null : `${code}_UNAVAILABLE` });
  return value;
}

export function outcomesFromSyncSteps(steps: SyncStepResult[]): SourceResult[] {
  const keys: Record<string, string> = {
    channel_info: 'syncIncludePublicInfo', invite_links: 'syncIncludeInviteLinks', historical_posts: 'syncIncludeHistoricalPosts',
    post_metrics: 'syncIncludePostMetrics', older_post_backfill: 'syncIncludeOlderPosts', broadcast_stats: 'syncIncludeChannelStats',
    managed_posts: 'syncIncludeManagedPosts', audience_snapshot: 'syncIncludeAudienceSnapshot',
  };
  return steps.flatMap((step) => {
    const source = keys[step.step];
    const disabledBackfill = step.step === 'older_post_backfill' && step.metadata?.disabled === true;
    if (!source || (step.status === 'skipped' && !disabledBackfill && !['broadcast_stats', 'managed_posts', 'audience_snapshot'].includes(step.step))) return [];
    return [{ source, status: step.status === 'success' ? 'success' as const : 'error' as const,
      errorCode: step.status === 'success' ? null : disabledBackfill ? 'OLDER_POSTS_DISABLED' : sourceFailureCode(new Error(step.message),
        step.step === 'broadcast_stats' ? (step.status === 'failed' ? 'CHANNEL_STATS_FAILED' : 'CHANNEL_STATS_UNAVAILABLE') : step.step === 'audience_snapshot' ? 'AUDIENCE_SNAPSHOT_UNAVAILABLE' : step.errorCode ?? 'SYNC_UNAVAILABLE') }];
  });
}

/** One bounded upsert per existing sync; errors never replace a success date. */
export async function recordChannelSourceResults(db: PrismaService, workspaceId: string, channelId: string, results: SourceResult[], at = new Date()) {
  if (!results.length) return 0;
  const safe = [...new Map(results.map(({ source, status, errorCode }) => [source, { source, status,
    errorCode: errorCode && /^[A-Z0-9_]{1,80}$/.test(errorCode) ? errorCode : status === 'error' ? 'SYNC_FAILED' : null }])).values()];
  return db.$executeRaw(Prisma.sql`
    INSERT INTO "TelegramChannelSyncSourceState" ("channelId", "source", "status", "lastAttemptAt", "lastSuccessAt", "lastErrorCode")
    SELECT c.id, r.source, r.status, ${at}::timestamp, CASE WHEN r.status = 'success' THEN ${at}::timestamp ELSE NULL END, r."errorCode"
    FROM "TelegramChannel" c CROSS JOIN jsonb_to_recordset(${JSON.stringify(safe)}::jsonb) AS r(source text, status text, "errorCode" text)
    WHERE c.id = ${channelId} AND c."workspaceId" = ${workspaceId}
    ON CONFLICT ("channelId", "source") DO UPDATE SET
      "status" = EXCLUDED."status", "lastAttemptAt" = EXCLUDED."lastAttemptAt",
      "lastSuccessAt" = COALESCE(EXCLUDED."lastSuccessAt", "TelegramChannelSyncSourceState"."lastSuccessAt"),
      "lastErrorCode" = COALESCE(EXCLUDED."lastErrorCode", "TelegramChannelSyncSourceState"."lastErrorCode")
    WHERE EXCLUDED."lastAttemptAt" >= "TelegramChannelSyncSourceState"."lastAttemptAt" AND (
      EXCLUDED."status" <> "TelegramChannelSyncSourceState"."status" OR
      (EXCLUDED."status" = 'error' AND EXCLUDED."lastErrorCode" IS DISTINCT FROM "TelegramChannelSyncSourceState"."lastErrorCode") OR
      (EXCLUDED."status" = 'success' AND ("TelegramChannelSyncSourceState"."lastSuccessAt" IS NULL OR
        EXCLUDED."lastAttemptAt" >= "TelegramChannelSyncSourceState"."lastSuccessAt" + INTERVAL '1 day')))
  `);
}

export function readChannelSourceHealth(db: PrismaService, workspaceId: string, channelId: string) {
  return db.telegramChannelSyncSourceState.findMany({ where: { channelId, channel: { workspaceId } }, orderBy: { source: 'asc' } });
}
