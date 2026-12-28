import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "@/providers/i18n-provider";
import ru from "@/i18n/locales/ru/ad-sales/common";
import { renderWithProviders } from "@/test/render-with-providers";
import { AdCampaignsTable } from "./campaigns-table";
import { AdmissionViewAnalyticsPanel, AttributionPreview } from "./ad-campaign-detail-panels";
import { HypothesisFormModal } from "./hypothesis-form-modal";
import { AdCampaignFunnelInsights } from "./ad-campaign-funnel-insights";
import { CreativeVerdictBadge } from "./creative-verdict-badge";
import { AdsSectionTabs } from "./ads-section-tabs";

describe("advertising Russian copy", () => {
  it("renders actual translated navigation and table headings on first render", () => {
    renderWithProviders(<I18nProvider initialLocale="ru" preloadedCatalogs={{ "ad-sales/common": ru }}>
      <AdsSectionTabs value="campaigns" />
      <AdCampaignsTable campaigns={[]} moneySettings={{}} rates={[]} showHypotheses={false} />
    </I18nProvider>);
    expect(screen.getByText("Рекламные кампании")).toBeInTheDocument();
    for (const name of ["Кампания", "Результаты", "Действия"]) expect(screen.getByRole("columnheader", { name })).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("ads.");
  });

  it("names the hypothesis window and its fields in Russian", () => {
    renderWithProviders(<I18nProvider initialLocale="ru" preloadedCatalogs={{ "ad-sales/common": ru }}>
      <HypothesisFormModal open hypothesis={null} channels={[]} renderCampaign={() => null} isSubmitting={false} onClose={() => {}} onSubmit={() => {}} />
    </I18nProvider>);
    for (const text of ["Создать гипотезу", "Свой Telegram-канал", "Описание", "Кампании", "Выбрано: 0", "Отмена", "Сохранить"])
      expect(screen.getAllByText(text, { exact: false }).length).toBeGreaterThan(0);
  });

  it.each([["ru", "Креатив: хороший", "Подписчиков: 12", "Воронка по ссылкам", "Хорошее"], ["en", "Creative: good", "12 subscribers", "Funnel by invite link", "GOOD"]] as const)(
    "follows the interface language in the campaign card (%s)", (locale, ...texts) => {
      const campaign = { id: "c1", admissionViewAnalytics: { latestBatch: { detectionMode: "EXACT_DELTA", dataQuality: "GOOD" } }, analytics: { linkFunnels: [{ inviteLinkId: "l1", name: "link", requests: 4, subscribers: 2, retention7d: null, bottleneck: { status: "ok", bottleneck: null } }] } } as never;
      renderWithProviders(<I18nProvider initialLocale={locale}>
        <CreativeVerdictBadge verdict="good" />
        <AttributionPreview item={{ title: "Channel", subscribersCount: 12 }} kind="channel" fallback="-" />
        <AdCampaignFunnelInsights campaign={campaign} />
        <AdmissionViewAnalyticsPanel campaign={campaign} />
      </I18nProvider>);
      for (const text of texts) expect(screen.getByText(text)).toBeInTheDocument();
    });
});
