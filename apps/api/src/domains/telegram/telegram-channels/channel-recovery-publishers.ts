import { orderedMtprotoPublishingSources } from '@api/telegram/shared/imports/telegram-publishing-source-order';
import type { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';

/** Accounts able to replace a schedule (post and delete), priority publisher first. */
export async function recoveryPublisherIds(
  sourceAccess: Pick<TelegramSourceAccessService, 'sourcesForChannel'>,
  workspaceId: string,
  channelId: string,
) {
  const sources = await sourceAccess.sourcesForChannel(workspaceId, channelId);
  return orderedMtprotoPublishingSources(
    sources.filter((source) => source.permissions.canDeleteMessages),
  ).map((source) => source.sourceId);
}
