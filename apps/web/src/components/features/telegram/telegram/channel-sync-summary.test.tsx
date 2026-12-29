import { screen } from "@testing-library/react";
import type { TelegramChannelSyncOutcome } from "@telegram-system/shared";
import { describe, expect, it } from "vitest";
import { useUiText } from "@/i18n/ui-text";
import { I18nProvider } from "@/providers/i18n-provider";
import { renderWithProviders } from "@/test/render-with-providers";
import { summarizeSync } from "./channel-sync-summary";

const result: TelegramChannelSyncOutcome = {
  status: "partial",
  publicInfo: { updated: true, subscribersCount: 120, reason: null },
  historical: {
    imported: 2,
    updated: 3,
    postsUpdated: 0,
    inviteLinksScope: null,
    inviteLinksFetchedTotal: 0,
    inviteLinksExpectedTotal: 0,
    inviteLinksMissingTotal: 0,
  },
  postsMetricsSync: { syncedPosts: 0 },
  olderPostsBackfill: { syncedPosts: 0 },
  channelStatsSync: { success: true, pointsUpserted: 7, snapshot: null },
  managedPosts: 1,
  steps: [{ step: "post_metrics", status: "failed" }],
};

function Summary() {
  const tx = useUiText();
  return <p>{summarizeSync(result, tx)}</p>;
}

describe("channel sync summary", () => {
  it.each([
    ["ru", ["Синхронизация завершена частично.", "Данные канала обновлены, подписчиков: 120.", "добавлено 2, обновлено 3", "Посты: обновлений нет.", "загружено точек графиков 7."], "Шагов с ошибкой: 1."],
    ["en", ["Sync completed partially.", "Channel info: refreshed, 120 subscribers.", "added 2, updated 3", "Posts: no post updates returned.", "loaded 7 chart points."], "Failed steps: 1."],
  ] as const)("speaks the interface language (%s)", (locale, sentences, failed) => {
    renderWithProviders(<I18nProvider initialLocale={locale}><Summary /></I18nProvider>);
    for (const sentence of sentences) expect(screen.getByText(sentence, { exact: false })).toBeInTheDocument();
    expect(screen.getByText(failed, { exact: false })).toBeInTheDocument();
  });
});
