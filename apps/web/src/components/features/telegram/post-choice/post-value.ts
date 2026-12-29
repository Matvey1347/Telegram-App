import type { TelegramSystemBotPostDraft } from "@telegram-system/shared";
import { telegramPreviewPlainText } from "@/components/features/telegram/telegram/telegram-post-preview-markup";

export type PostSource = "bot" | "write" | "later" | "none" | "creative" | "published";
type HeldPost = { draft: TelegramSystemBotPostDraft; creativeId?: string };

/** The answer to "where is the post?" of one row; it is kept in the draft of its window. */
export type PostValue = {
  source: PostSource;
  /** What goes out. Null for "later", "none" and "published", and while the post has not been given. */
  draft: TelegramSystemBotPostDraft | null;
  /** The chosen one, only with the source "creative". */
  creativeId?: string;
  /** The posts of the other sources: changing the source erases nothing. Never sent. */
  kept?: Partial<Record<PostSource, HeldPost>>;
};

export const EMPTY_POST: TelegramSystemBotPostDraft = { title: "", text: "", imageUrls: [], buttonRows: [] };

export const hasPost = (draft?: TelegramSystemBotPostDraft | null) => Boolean(draft &&
  (draft.text.trim() || draft.mediaItems?.length || draft.imageUrls.some(url => url.trim())));

/** The title is only a name in our lists, so it follows the first line of the text. */
export function titledPost<T extends TelegramSystemBotPostDraft>(draft: T): T {
  const line = telegramPreviewPlainText(draft.text).split("\n").find(part => part.trim())?.trim();
  return { ...draft, title: line?.slice(0, 120) || draft.title.trim() || "Post" };
}

export function withSource(value: PostValue, source: PostSource): PostValue {
  if (source === value.source) return value;
  const { [source]: back, ...others } = value.kept ?? {};
  return { source, draft: back?.draft ?? null, creativeId: back?.creativeId,
    kept: value.draft ? { ...others, [value.source]: { draft: value.draft, creativeId: value.creativeId } } : others };
}

export const withPost = (value: PostValue, draft: TelegramSystemBotPostDraft): PostValue => ({ ...value, draft: titledPost(draft) });

/** A post from the bot. It is late when the row no longer takes its post from there, and then changes nothing. */
export const withBotPost = (value: PostValue, draft: TelegramSystemBotPostDraft) => value.source === "bot" ? withPost(value, draft) : value;
