import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useUiText } from "@/i18n/ui-text";
import { I18nProvider } from "@/providers/i18n-provider";
import { renderWithProviders } from "@/test/render-with-providers";
import { summarizeSync } from "./channel-analytics/use-channel-analytics-mutations";
import { summarizeSync as summarizeListSync } from "./telegram-channels-workspace-utils";

const result = {
  status: "partial",
  publicInfo: { updated: true, subscribersCount: 120 },
  historical: { imported: 2, updated: 3 },
  channelStatsSync: { success: true, pointsUpserted: 7 },
  managedPostsSync: { posts: [{}] },
  steps: [{ status: "failed" }],
};

function Summary() {
  const tx = useUiText();
  return <><p>{summarizeSync(result, tx)}</p><p>{summarizeListSync(result, tx)}</p></>;
}

describe("channel sync summary", () => {
  it.each([
    ["ru", ["Синхронизация завершена частично.", "Данные канала обновлены, подписчиков: 120.", "добавлено 2, обновлено 3", "Посты: обновлений нет.", "загружено точек графиков 7."], "Шагов с ошибкой: 1."],
    ["en", ["Sync completed partially.", "Channel info: refreshed, 120 subscribers.", "added 2, updated 3", "Posts: no post updates returned.", "loaded 7 chart points."], "Failed steps: 1."],
  ] as const)("speaks the interface language (%s)", (locale, sentences, failed) => {
    renderWithProviders(<I18nProvider initialLocale={locale}><Summary /></I18nProvider>);
    // The channel page and the channel list say the same thing.
    for (const sentence of sentences) expect(screen.getAllByText(sentence, { exact: false })).toHaveLength(2);
    expect(screen.getByText(failed, { exact: false })).toBeInTheDocument();
  });
});
