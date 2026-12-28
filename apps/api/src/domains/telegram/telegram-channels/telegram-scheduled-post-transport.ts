import { Prisma, type TelegramManagedPost } from '@prisma/client';

type ScheduledPost = Pick<
  TelegramManagedPost,
  'scheduleMode' | 'botOnlySchedule' | 'sourceType'
> & { telegramScheduledMessageIds?: string[] };

/** Who sends a waiting post: our bot at its time, or Telegram, which already holds it. */
export function scheduledPostTransport(post: ScheduledPost) {
  if (
    post.scheduleMode === 'TELEGRAM_NATIVE' ||
    post.telegramScheduledMessageIds?.length
  )
    return 'MTPROTO';
  if (post.scheduleMode === 'LOCAL' && post.botOnlySchedule) return 'BOT';
  return post.sourceType ?? 'UNKNOWN';
}

/** `scheduledPostTransport` for the database; the integration test holds the two together. */
export const scheduledTransportSql = Prisma.sql`CASE
  WHEN p."scheduleMode" = 'TELEGRAM_NATIVE' OR COALESCE(cardinality(p."telegramScheduledMessageIds"), 0) > 0 THEN 'MTPROTO'
  WHEN p."scheduleMode" = 'LOCAL' AND p."botOnlySchedule" THEN 'BOT'
  ELSE COALESCE(p."sourceType"::text, 'UNKNOWN') END`;
