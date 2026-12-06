import { TelegramSourceType } from '@prisma/client';

import { TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID } from '@api/telegram/shared/imports/telegram-source-access.service';
import { orderedMtprotoPublishingSources } from '@api/telegram/shared/imports/telegram-publishing-source-order';

type PublishSource = Parameters<typeof orderedMtprotoPublishingSources>[0][number];

export function managedPostRequiresBotApi(input: {
  hasInlineButtons: boolean;
  requiresRichMessage: boolean;
  // Kept as compatibility inputs while callers migrate. Neither is a
  // transport requirement: plain advertising copy can use MTProto.
  isAdvertisingPost?: boolean;
  existingSourceType?: TelegramSourceType | null;
  hasExistingPublication?: boolean;
}) {
  // Advertising is content, not a transport constraint. Forcing every ad
  // through Bot API silently discards the larger caption capability of a
  // connected Premium MTProto account and splits otherwise valid media posts.
  // Only Telegram features that Bot API actually owns require that transport.
  return input.hasInlineButtons || input.requiresRichMessage;
}

export function selectManagedPostPublishingSource<T extends PublishSource>(
  sources: T[],
  options: {
    existingScheduledSourceId?: string | null;
    requiresBotApi: boolean;
    preferredBotSourceId?: string;
    preferProductionBot?: boolean;
  },
) {
  const botSourceId = options.preferProductionBot
    ? TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID
    : options.preferredBotSourceId;
  const bot = sources.find(
    (source) =>
      source.sourceType === TelegramSourceType.BOT &&
      source.permissions.canPostMessages &&
      (!botSourceId || source.sourceId === botSourceId),
  );
  if (options.requiresBotApi) return bot;
  if (options.preferProductionBot && bot) return bot;

  return orderedMtprotoPublishingSources(sources, options.existingScheduledSourceId)[0] ?? bot;
}
