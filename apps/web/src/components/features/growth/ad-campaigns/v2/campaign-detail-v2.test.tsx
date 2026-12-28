import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render-with-providers";
import { I18nProvider } from "@/providers/i18n-provider";
import ru from "@/i18n/locales/ru/ad-sales/common";
import en from "@/i18n/locales/en/ad-sales/common";
import { CampaignDetailV2 } from "./campaign-detail-v2";

const state = vi.hoisted(() => ({ campaign: {} as Record<string, unknown> }));
vi.mock("../use-campaign-detail", () => ({
  useCampaignDetail: () => ({ campaign: state.campaign, displayCurrency: "UAH", recalcMutation: {} }),
}));
vi.mock("@/components/layout/page-tab-head", () => ({ PageTabHead: () => null }));
vi.mock("../ad-campaign-detail-panels", () => ({
  AdmissionViewAnalyticsPanel: () => null, AnalyticsPanel: () => null, AttributionPreview: () => null,
  formatDateTime: () => "-", formatNumber: () => "0",
}));
vi.mock("../ad-campaign-funnel-insights", () => ({ AdCampaignFunnelInsights: () => null }));
vi.mock("../ad-campaign-retention-panel", () => ({ RetentionPanel: () => null }));
vi.mock("../ad-campaign-placements-panel", () => ({ PlacementsPanel: () => <p>Placements block</p> }));

describe("v2 campaign page", () => {
  it("says when there is no exchange rate and prints a dash without a subscriber", () => {
    state.campaign = {
      price: 18, currency: "USD", advertisingChannels: [],
      resultMoney: { currency: "USD", rateUnavailable: true, spend: 18, cpa: null, peakCpa: null, kpi: null },
    };
    renderWithProviders(<CampaignDetailV2 id="campaign" />);
    expect(screen.getByText("Exchange rate unavailable")).toBeInTheDocument();
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.getByText("Spent 18 USD")).toBeInTheDocument();
  });

  it.each([["ru", ru, "хорошо", "Смешанная"], ["en", en, "good", "Mixed"]] as const)("names the status and attribution in the interface language (%s)", (locale, catalog, status, attribution) => {
    state.campaign = { price: 18, currency: "USD", advertisingChannels: [], overallStatus: "good", isMixedAttribution: true };
    renderWithProviders(<I18nProvider initialLocale={locale} preloadedCatalogs={{ "ad-sales/common": catalog }}><CampaignDetailV2 id="campaign" /></I18nProvider>);
    expect(screen.getByText(status)).toBeInTheDocument();
    expect(screen.getByText(attribution)).toBeInTheDocument();
  });
});
