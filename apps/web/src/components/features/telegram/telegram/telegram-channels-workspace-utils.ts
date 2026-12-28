import {
  type AdvertisingChannel,
  type ImportedTelegramSource,
  type TelegramChannel,
} from "@/lib/api";
import type { UiText } from "@/i18n/ui-text";
import { channelSyncSentences } from "./channel-sync-summary";
import { ApiStreamError } from "@/lib/http/api-progress";

export function requestErrorMessage(error: unknown, fallback: string) {
  if (error instanceof ApiStreamError) return error.message || fallback;
  const responseError = error as { response?: { data?: { message?: string } } };
  return responseError?.response?.data?.message || fallback;
}
export function formatLocalDate(value?: string | Date | null) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function isOwnChannel(channel: TelegramChannel) {
  return Array.isArray(channel.adminLinks) && channel.adminLinks.length > 0;
}

export function isPersonSource(
  source: ImportedTelegramSource,
): source is AdvertisingChannel {
  return "kind" in source && source.kind === "person";
}
export function summarizeSync(result: any, tx: UiText) {
  const { info, links, missingLinks, posts, analytics } = channelSyncSentences(result, tx);
  return [
    result?.status === "partial" ? tx("Sync completed partially.") : tx("Sync completed."),
    info,
    links,
    missingLinks,
    posts,
    analytics,
  ]
    .filter(Boolean)
    .join("\n");
}
