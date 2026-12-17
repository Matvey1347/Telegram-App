import { emojiCategoryLabels, type EmojiIcon } from "@/lib/emoji-icons";
import { emojiLocalizedSearchTerms, type UiLocale } from "@/lib/ui-i18n";
import type {
  RecentIcon,
  RecentSavedIcon,
  RecentStandardIcon,
} from "./icon-picker-browser";

export function stripExtension(fileName: string) {
  return fileName.replace(/\.[^.]+$/, "");
}

export const RECENT_KEY = "telegram-system-recent-icons";
export const RECENT_LIMIT = 12;

export function loadRecentIcons(): RecentIcon[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as RecentIcon[];
    return Array.isArray(parsed) ? parsed.slice(0, RECENT_LIMIT) : [];
  } catch {
    return [];
  }
}

export function isStandardRecent(icon: RecentIcon): icon is RecentStandardIcon {
  return icon.kind === "standard";
}

export function matchesSearch(icon: EmojiIcon, search: string, locale?: UiLocale) {
  if (!search) return true;
  const haystack =
    `${icon.emoji} ${icon.name} ${icon.keywords.join(" ")} ${emojiCategoryLabels[icon.category]} ${emojiLocalizedSearchTerms(icon.name, icon.category, locale)}`.toLowerCase();
  return haystack.includes(search);
}

export function matchesRecentStandard(
  item: RecentStandardIcon,
  search: string,
  locale?: UiLocale,
) {
  if (!search) return true;
  const haystack =
    `${item.emoji} ${item.name} ${item.keywords.join(" ")} ${emojiCategoryLabels[item.category]} ${emojiLocalizedSearchTerms(item.name, item.category, locale)}`.toLowerCase();
  return haystack.includes(search);
}

export function selectableSavedIcon(
  icon: RecentSavedIcon["icon"],
  allowImages: boolean,
) {
  return (
    (allowImages && icon.type === "image") ||
    (icon.type === "emoji" && Boolean(icon.emoji?.includes("tg://emoji?id=")))
  );
}

export function matchesRecentSaved(item: RecentSavedIcon, search: string) {
  if (!search) return true;
  return item.icon.name.toLowerCase().includes(search);
}
