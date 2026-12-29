import type {
  CrossPromotionPlacementPost,
  CrossPromotionTargetInput,
  TelegramSystemBotPostDraft,
} from "@telegram-system/shared";
import type { TelegramChannel } from "@/lib/api";
import {
  channelLocalDateKey,
  channelLocalTime,
} from "@/lib/features/growth/telegram-ad-sales";
import type { PostValue } from "@/components/features/telegram/post-choice/post-value";
import type { TelegramChannelScopeMode } from "@/components/features/telegram/telegram/telegram-channel-scope-selector";
import type { CrossPromotionPlacementSettingsValue } from "./cross-promotion-placement-settings";

/** Where a person takes the post from, and the posts of the other sources. Kept in drafts, never sent. */
export type PostAnswer = Pick<PostValue, "source" | "kept"> & { laterChosen?: true };

export type AdditionalCrossPromotionPublisherPost = {
  id: string;
  post: TelegramSystemBotPostDraft;
  settings: CrossPromotionPlacementSettingsValue;
  /** A person set this time: it no longer follows the main one. Kept in drafts, never sent. */
  timeChosen?: boolean;
  /** The same for the format. */
  formatChosen?: boolean;
  answer?: PostAnswer;
};
/** What the first publication would keep in the list above: the form has separate fields for its post, day and time. */
export type MainPublication = Pick<AdditionalCrossPromotionPublisherPost, "id" | "timeChosen" | "formatChosen" | "answer">;

export const emptyCrossPromotionPost = (): TelegramSystemBotPostDraft => ({
  title: "",
  text: "",
  imageUrls: [],
  buttonRows: [],
});

/** Old plans have no row ids. Give only ambiguous rows identities when reopening. */
export function identifyRepeatedTargets(targets: CrossPromotionTargetInput[]): CrossPromotionTargetInput[] {
  const counts = new Map<string, number>();
  for (const target of targets) if (!target.clientId) counts.set(target.telegramChannelId, (counts.get(target.telegramChannelId) ?? 0) + 1);
  return targets.map((target) => !target.clientId && (counts.get(target.telegramChannelId) ?? 0) > 1
    ? { ...target, clientId: `legacy-${crypto.randomUUID()}` } : target);
}

type StoredPlacement = NonNullable<
  CrossPromotionPlacementPost["publisherPlacements"]
>[number];

export function placementSettingsFromStored(
  placements: StoredPlacement[],
  timezone: string,
): CrossPromotionPlacementSettingsValue {
  return {
    formatIds: Object.fromEntries(
      placements.map((placement) => [
        placement.telegramChannelId,
        placement.telegramAdProductId ?? "",
      ]),
    ),
    dates: Object.fromEntries(
      placements.map((placement) => [
        placement.telegramChannelId,
        channelLocalDateKey(new Date(placement.scheduledAt), timezone),
      ]),
    ),
    times: Object.fromEntries(
      placements.map((placement) => [
        placement.telegramChannelId,
        channelLocalTime(new Date(placement.scheduledAt), timezone),
      ]),
    ),
  };
}

export type CrossPromotionModalDraft = {
  iconId: string | null;
  title: string;
  publisherMode: TelegramChannelScopeMode;
  publisherNetworkId: string;
  publisherIds: string[];
  partnerIds: string[];
  partnerAdvertiserId?: string | null;
  partnerContact?: string;
  partnerTelegram?: string;
  targets: CrossPromotionTargetInput[];
  post: TelegramSystemBotPostDraft;
  additionalPublisherPosts?: AdditionalCrossPromotionPublisherPost[];
  mainPublication?: MainPublication;
  date: string;
  partnerDate?: string;
  time: string;
  publisherSettings: CrossPromotionPlacementSettingsValue;
  partnerSettings: CrossPromotionPlacementSettingsValue;
  outboundMode: "PROMO" | "CUSTOM";
  outboundPost: TelegramSystemBotPostDraft;
  /** The same for the own post that replaces the promos. */
  ownPostAnswer?: PostAnswer;
  importedChannels: TelegramChannel[];
  /** What a window opened from a calendar slot started with, its own defaults included: none of it is the person's work. */
  openedWith?: Omit<CrossPromotionModalDraft, "openedWith">;
};

const sortedJson = (value: unknown) =>
  JSON.stringify(value, (_, item) => item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
    : item);

export const sameCrossPromotionDraftValue = (left: unknown, right: unknown) => sortedJson(left) === sortedJson(right);

export function normalizeCrossPromotionModalDraft(
  value: unknown,
): CrossPromotionModalDraft | null {
  if (!value || typeof value !== "object") return null;
  const draft = value as Partial<CrossPromotionModalDraft>;
  if (!Array.isArray(draft.publisherIds) || !draft.post) return null;
  return {
    ...(draft as CrossPromotionModalDraft),
    publisherMode: draft.publisherMode ?? "channels",
    publisherNetworkId: draft.publisherNetworkId ?? "",
    partnerIds: Array.isArray(draft.partnerIds) ? draft.partnerIds : [],
    targets: Array.isArray(draft.targets) ? draft.targets : [],
    partnerDate: draft.partnerDate ?? draft.date,
    publisherSettings: draft.publisherSettings ?? { formatIds: {}, times: {} },
    partnerSettings: draft.partnerSettings ?? { formatIds: {}, times: {} },
    outboundMode: draft.outboundMode ?? "PROMO",
    outboundPost: draft.outboundPost ?? emptyCrossPromotionPost(),
    additionalPublisherPosts: Array.isArray(draft.additionalPublisherPosts)
      ? draft.additionalPublisherPosts
      : [],
    importedChannels: Array.isArray(draft.importedChannels)
      ? draft.importedChannels
      : [],
  };
}

function hasPostContent(post: TelegramSystemBotPostDraft) {
  return Boolean(
    post.title?.trim() ||
    post.text.trim() ||
    post.imageUrls.length ||
    post.mediaItems?.length ||
    post.buttonRows?.some((row) => row.length),
  );
}

export function hasMeaningfulCrossPromotionDraft(
  draft: CrossPromotionModalDraft,
) {
  const { openedWith, ...current } = draft;
  if (openedWith) return !sameCrossPromotionDraftValue(current, openedWith);
  return Boolean(
    draft.title.trim() ||
    draft.iconId ||
    draft.publisherIds.length ||
    draft.publisherNetworkId ||
    draft.partnerIds.length ||
    draft.partnerAdvertiserId ||
    draft.partnerContact?.trim() ||
    draft.partnerTelegram?.trim() ||
    draft.targets.some((target) => Boolean(target.promoId || target.inviteLinkId)) ||
    hasPostContent(draft.post) ||
    Boolean(
      draft.additionalPublisherPosts?.some((item) => hasPostContent(item.post)),
    ) ||
    hasPostContent(draft.outboundPost) ||
    Object.keys(draft.publisherSettings?.formatIds ?? {}).length ||
    Object.keys(draft.publisherSettings?.times ?? {}).length ||
    Object.keys(draft.partnerSettings?.formatIds ?? {}).length ||
    Object.keys(draft.partnerSettings?.times ?? {}).length,
  );
}
