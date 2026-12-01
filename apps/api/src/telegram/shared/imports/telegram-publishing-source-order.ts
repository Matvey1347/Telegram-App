import { TelegramSourceType } from '@prisma/client';

type MtprotoPublishingSource = {
  sourceId: string;
  sourceType: TelegramSourceType;
  permissions: { canPostMessages: boolean };
  accountLastCheckedAt?: Date | string | null;
  mtprotoPublishingEnabled?: boolean | null;
  isPriorityPublisher?: boolean | null;
};

function accountCheckTime(source: MtprotoPublishingSource) {
  const value = source.accountLastCheckedAt && new Date(source.accountLastCheckedAt).getTime();
  return Number.isFinite(value) ? Number(value) : 0;
}

export function orderedMtprotoPublishingSources<T extends MtprotoPublishingSource>(
  sources: T[],
  existingScheduledSourceId?: string | null,
) {
  return sources
    .filter((source) =>
      source.sourceType === TelegramSourceType.MTPROTO &&
      source.mtprotoPublishingEnabled !== false &&
      source.permissions.canPostMessages,
    )
    .sort((left, right) =>
      Number(Boolean(right.isPriorityPublisher)) - Number(Boolean(left.isPriorityPublisher)) ||
      Number(right.sourceId === existingScheduledSourceId) - Number(left.sourceId === existingScheduledSourceId) ||
      accountCheckTime(right) - accountCheckTime(left),
    );
}
