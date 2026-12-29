import { TelegramSourceType, type TelegramManagedPost } from '@prisma/client';
import { orderedMtprotoPublishingSources } from '@api/telegram/shared/imports/telegram-publishing-source-order';
import { parseTelegramCustomEmojiTokens } from '@api/telegram/shared/markup/telegram-custom-emoji-markup';
import { requiresNativeTelegramRichMessage } from '@api/telegram/shared/markup/telegram-markup';
import {
  orderedBotPublishingSources,
  senderKey,
} from './managed-post-publishing-source';
import { managedPostDeliveryContext } from './telegram-managed-post-delivery-context';
import {
  ADVERTISE_SYSTEM_GROUP_KEY,
  MUTUAL_PROMOTION_SYSTEM_GROUP_KEY,
} from './telegram-channels.internal';

/**
 * Connecting and downloading media may take this long. After it the bot gets
 * the rest of the same claim, so a stuck account cannot make the post late.
 */
const PREPARATION_MS = 10_000;

type Source = Parameters<typeof orderedMtprotoPublishingSources>[0][number] & {
  sourceId: string;
  isPremium?: boolean | null;
};

export function isOrganicPost(post: {
  _count?: { adSalePlacements: number };
  group?: { systemKey: string | null } | null;
  mutualPromotionDelivery?: unknown;
}) {
  return (
    !post._count?.adSalePlacements &&
    !post.mutualPromotionDelivery &&
    post.group?.systemKey !== ADVERTISE_SYSTEM_GROUP_KEY &&
    post.group?.systemKey !== MUTUAL_PROMOTION_SYSTEM_GROUP_KEY
  );
}

/** Telegram drops custom emoji from bot messages; only plain posts can avoid the bot. */
export function wantsPremiumEmojiSender(
  post: Parameters<typeof isOrganicPost>[0] &
    Pick<
      TelegramManagedPost,
      'text' | 'scheduleMode' | 'publishMode' | 'telegramMessageIds'
    > & { botAdLink?: unknown },
  hasInlineButtons: boolean,
) {
  const text = post.text ?? '';
  return (
    post.scheduleMode === 'LOCAL' &&
    post.publishMode !== 'RICH_MESSAGE' &&
    !hasInlineButtons &&
    !post.botAdLink &&
    !post.telegramMessageIds?.length &&
    isOrganicPost(post) &&
    parseTelegramCustomEmojiTokens(text).length > 0 &&
    !requiresNativeTelegramRichMessage(text)
  );
}

/**
 * The Premium account for the first attempt of a scheduled post, or for a post
 * it already delivered. Without a bot to fall back to, nothing changes.
 */
export function premiumEmojiSender<T extends Source>(
  postId: string,
  sources: T[],
): T | undefined {
  const delivery = managedPostDeliveryContext.getStore();
  if (delivery?.postId !== postId) return;
  const delivered = delivery.acceptedVia === TelegramSourceType.MTPROTO;
  if (
    !delivered &&
    (!delivery.premiumFirst || !orderedBotPublishingSources(sources).length)
  )
    return;
  const accounts = orderedMtprotoPublishingSources(sources);
  const source =
    accounts.find((candidate) => candidate.isPremium) ??
    (delivered ? accounts[0] : undefined);
  if (source && !delivered) delivery.premiumSender = senderKey(source);
  return source;
}

/**
 * The signal of the running claim. For the Premium account it also limits the
 * preparation, but never a request that may have left.
 */
export function publicationSendGuard(rescheduleSignal?: AbortSignal) {
  const delivery = managedPostDeliveryContext.getStore();
  const signal = rescheduleSignal ?? delivery?.signal;
  if (!signal || !delivery?.premiumFirst || !delivery.premiumSender)
    return { signal };
  const preparation = new AbortController();
  const timer = setTimeout(() => preparation.abort(), PREPARATION_MS);
  timer.unref?.();
  return {
    signal: AbortSignal.any([signal, preparation.signal]),
    beforeSend: () => {
      clearTimeout(timer);
      return Promise.resolve();
    },
  };
}
