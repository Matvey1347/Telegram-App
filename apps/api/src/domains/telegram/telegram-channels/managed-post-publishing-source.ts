import { TelegramSourceType } from '@prisma/client';

import { orderedMtprotoPublishingSources } from '@api/telegram/shared/imports/telegram-publishing-source-order';

type PublishSource = Parameters<
  typeof orderedMtprotoPublishingSources
>[0][number] & {
  sourceId: string;
  publishingOrder?: number | null;
};

// Bots with a registry position come first (1 = primary, then reserves).
// Bots without a position keep their list order after them, so channels that
// never set an order behave as before. Array#sort is stable.
export function orderedBotPublishingSources<T extends PublishSource>(
  sources: T[],
) {
  const rank = (source: T) =>
    source.publishingOrder ?? Number.POSITIVE_INFINITY;
  return sources
    .filter(
      (source) =>
        source.sourceType === TelegramSourceType.BOT &&
        source.permissions.canPostMessages,
    )
    .sort((left, right) => {
      const a = rank(left);
      const b = rank(right);
      return a === b ? 0 : a < b ? -1 : 1;
    });
}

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

export const senderKey = (source: {
  sourceType: TelegramSourceType;
  sourceId: string;
}) => `${source.sourceType}:${source.sourceId}`;

export function selectManagedPostPublishingSource<T extends PublishSource>(
  allSources: T[],
  options: {
    existingScheduledSourceId?: string | null;
    requiresBotApi: boolean;
    preferredBotSourceId?: string;
    // Senders (see senderKey) that definitively refused this publication.
    refusedSenders?: ReadonlySet<string>;
  },
) {
  const sources = options.refusedSenders?.size
    ? allSources.filter(
        (source) => !options.refusedSenders!.has(senderKey(source)),
      )
    : allSources;
  const bot = orderedBotPublishingSources(sources).find(
    (source) =>
      !options.preferredBotSourceId ||
      source.sourceId === options.preferredBotSourceId,
  );
  if (options.requiresBotApi) return bot;
  // After a bot refused, the remaining bots come before MTProto (plan 5.2).
  if (
    bot &&
    allSources.some(
      (source) =>
        source.sourceType === TelegramSourceType.BOT &&
        options.refusedSenders?.has(senderKey(source)),
    )
  )
    return bot;

  return (
    orderedMtprotoPublishingSources(
      sources,
      options.existingScheduledSourceId,
    )[0] ?? bot
  );
}
