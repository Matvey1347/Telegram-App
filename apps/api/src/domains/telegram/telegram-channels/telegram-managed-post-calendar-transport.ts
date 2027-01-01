import type {
  TelegramManagedPost,
  TelegramManagedPostSendOperation,
} from '@prisma/client';
import type { TelegramManagedPostCalendarTransport } from '@telegram-system/shared';
import { UNCERTAIN_SEND_STATUSES } from './managed-post-unknown-check';

type CalendarDeliveryEvidence = Pick<
  TelegramManagedPost,
  | 'status'
  | 'origin'
  | 'scheduleMode'
  | 'botOnlySchedule'
  | 'sourceType'
  | 'sourceId'
  | 'publishMode'
  | 'telegramRemoteStatus'
  | 'telegramScheduledMessageIds'
  | 'telegramMessageIds'
  | 'telegramIdVerificationStatus'
  | 'telegramLinkSource'
> & {
  sendOperations: Pick<
    TelegramManagedPostSendOperation,
    'status' | 'sourceType' | 'messageIds'
  >[];
};

export const calendarFailedSendStatuses = [
  'BLOCKED',
  ...UNCERTAIN_SEND_STATUSES,
];
export const calendarSendOperationStatuses = [
  'ACKED',
  ...calendarFailedSendStatuses,
];

export function calendarDeliveryTransport(
  post: CalendarDeliveryEvidence,
): TelegramManagedPostCalendarTransport {
  const uncertain = post.sendOperations.some(({ status }) =>
    UNCERTAIN_SEND_STATUSES.includes(status),
  );
  if (post.status !== 'PUBLISHED') {
    if (post.telegramRemoteStatus === 'MISSING') return 'MISSING';
    if (uncertain) return 'UNKNOWN';
    if (post.sendOperations.some(({ status }) => status === 'BLOCKED'))
      return 'BLOCKED';
    if (post.status !== 'SCHEDULED') return 'UNKNOWN';

    if (
      post.telegramRemoteStatus === 'SCHEDULED' &&
      post.telegramScheduledMessageIds.length &&
      post.sourceType === 'MTPROTO' &&
      (post.scheduleMode === 'TELEGRAM_NATIVE' || post.scheduleMode === null)
    )
      return 'MTPROTO';

    if (
      post.scheduleMode === 'LOCAL' &&
      post.botOnlySchedule &&
      post.telegramRemoteStatus === 'NONE' &&
      !post.telegramScheduledMessageIds.length &&
      !post.sendOperations.some(({ status }) => status === 'ACKED')
    )
      return 'BOT';

    return 'UNKNOWN';
  }

  const publishedIds = new Set(post.telegramMessageIds);
  const confirmed = new Map<string, 'BOT' | 'MTPROTO'>();
  const acknowledged = post.sendOperations.filter(
    ({ status }) => status === 'ACKED',
  );
  for (const { sourceType, messageIds } of acknowledged) {
    for (const id of messageIds) {
      if (!publishedIds.has(id)) continue;
      const previous = confirmed.get(id);
      if (previous && previous !== sourceType) return 'UNKNOWN';
      confirmed.set(id, sourceType);
    }
  }
  const transports = new Set(confirmed.values());
  if (transports.size > 1) return 'MIXED';
  if (transports.size === 1 && confirmed.size === publishedIds.size)
    return transports.has('BOT') ? 'BOT' : 'MTPROTO';
  // A journal for different or incomplete message IDs cannot confirm this publication.
  if (acknowledged.length || uncertain) return 'UNKNOWN';

  if (
    !publishedIds.size ||
    (post.telegramRemoteStatus !== 'PUBLISHED' &&
      post.telegramRemoteStatus !== 'AUTO_DELETED') ||
    post.telegramIdVerificationStatus !== 'VERIFIED' ||
    post.telegramLinkSource !== 'AUTO'
  )
    return 'UNKNOWN';

  if (post.scheduleMode === 'TELEGRAM_NATIVE' && post.sourceType === 'MTPROTO')
    return 'MTPROTO';
  // The publisher clears scheduleMode when it sends. A LOCAL or BATCH value left
  // here is only the planned route of a post reconciled with a manual message.
  if (
    post.scheduleMode === null &&
    post.origin === 'SYSTEM' &&
    post.sourceId &&
    post.publishMode
  )
    return post.sourceType ?? 'UNKNOWN';
  return 'UNKNOWN';
}
