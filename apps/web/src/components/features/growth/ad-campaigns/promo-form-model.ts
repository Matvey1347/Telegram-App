import {
  normalizeTelegramPostMediaItems,
  type TelegramPostButtonRows,
  type TelegramPostMediaItem,
} from "@telegram-system/shared";
import type { Promo } from "@/lib/api";
import type { ReusablePromoPost } from "./promo-invite-template";

/** The client of a client promo, as much of it as the form has to show. */
export type PromoClient = {
  id: string;
  displayName: string;
  photoUrl?: string | null;
};

export type PromoFormPayload = {
  telegramChannelId?: string | null;
  advertiserId?: string | null;
  assignedMemberId?: string | null;
  iconId?: string | null;
  title: string;
  text: string;
  plainText?: string | null;
  formattedHtml?: string | null;
  imageData?: string;
  imageUrls: string[];
  mediaItems: TelegramPostMediaItem[];
  buttonRows: TelegramPostButtonRows;
  isClient?: boolean;
  isLeads?: boolean;
  leadTypes?: string[];
};

export type PromoModalDraft = {
  iconId: string | null;
  assignedMemberId: string | null;
  channelId: string;
  client?: PromoClient | null;
  isClient: boolean;
  isLeads?: boolean;
  leadTypes?: string[];
  title: string;
  post: ReusablePromoPost;
};

export const emptyPromoPost = (): ReusablePromoPost => ({
  text: "",
  imageUrls: [],
  mediaItems: [],
  buttonRows: [],
});

export const emptyPromoModalDraft = (
  isClient = false,
  isLeads = false,
): PromoModalDraft => ({
  iconId: null,
  assignedMemberId: null,
  channelId: "",
  client: null,
  isClient,
  isLeads,
  leadTypes: [],
  title: "",
  post: emptyPromoPost(),
});

export function isMeaningfulPromoModalDraft(draft: PromoModalDraft) {
  return Boolean(
    draft.title.trim() ||
    draft.iconId ||
    draft.assignedMemberId ||
    draft.channelId ||
    draft.client ||
    draft.leadTypes?.length ||
    hasPromoPostContent(draft.post),
  );
}

/**
 * A client promo is made for the client's channels, so it gets none of ours.
 * One saved as a client promo with a channel before that rule keeps it.
 */
export function promoPayloadOwner(input: {
  isClient: boolean;
  isLeads?: boolean;
  leadTypes?: string[];
  channelId: string;
  client: PromoClient | null;
  initial?: Pick<
    Promo,
    "isClient" | "isLeads" | "telegramChannelId" | "advertiserId"
  >;
}) {
  const clientId =
    input.isClient || input.isLeads ? input.client?.id : undefined;
  // The web is released before the API, which refuses fields it does not know:
  // the client is sent only when there is one, or a saved one has to be cleared.
  const advertiser = clientId
    ? { advertiserId: clientId }
    : input.initial?.advertiserId
      ? { advertiserId: null }
      : {};
  // The same for the «Заливы» fields: only a leads creative carries them.
  const leads = input.isLeads
    ? { isLeads: true, leadTypes: input.leadTypes ?? [] }
    : input.initial?.isLeads
      ? { isLeads: false }
      : {};
  if (!input.isClient)
    return {
      telegramChannelId: input.channelId || null,
      ...advertiser,
      ...leads,
    };
  return {
    telegramChannelId: input.initial?.isClient
      ? (input.initial.telegramChannelId ?? null)
      : null,
    ...advertiser,
    ...leads,
  };
}

export function postFromPromo(promo?: Promo): ReusablePromoPost {
  const imageUrls = promo?.imageUrls?.length
    ? promo.imageUrls
    : promo?.imageData
      ? [promo.imageData]
      : [];
  return promo
    ? {
        text: promo.text ?? "",
        plainText: promo.plainText,
        formattedHtml: promo.formattedHtml,
        imageUrls,
        mediaItems: normalizeTelegramPostMediaItems(
          promo.mediaItems,
          imageUrls,
        ),
        buttonRows: promo.buttonRows ?? [],
      }
    : emptyPromoPost();
}

export function hasPromoPostContent(post: ReusablePromoPost) {
  return Boolean(
    post.text.trim() ||
    post.imageUrls.length ||
    post.mediaItems?.length ||
    post.buttonRows.length,
  );
}

export function normalizePromoModalDraft(
  value: unknown,
): PromoModalDraft | null {
  if (!value || typeof value !== "object") return null;
  const draft = value as Partial<PromoModalDraft>;
  if (!draft.post || typeof draft.title !== "string") return null;
  return {
    iconId: draft.iconId ?? null,
    assignedMemberId: draft.assignedMemberId ?? null,
    channelId: draft.channelId ?? "",
    client: draft.client?.id ? draft.client : null,
    isClient: draft.isClient === true,
    isLeads: draft.isLeads === true,
    leadTypes: draft.leadTypes ?? [],
    title: draft.title,
    post: {
      ...emptyPromoPost(),
      ...draft.post,
      imageUrls: draft.post.imageUrls ?? [],
      mediaItems: draft.post.mediaItems ?? [],
      buttonRows: draft.post.buttonRows ?? [],
    },
  };
}
