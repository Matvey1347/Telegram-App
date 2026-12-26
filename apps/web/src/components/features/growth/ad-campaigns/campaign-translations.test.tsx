import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "@/providers/i18n-provider";
import ru from "@/i18n/locales/ru/ad-sales/common";
import { renderWithProviders } from "@/test/render-with-providers";
import { AdCampaignsTable } from "./campaigns-table";
import { AdsSectionTabs } from "./ads-section-tabs";
import { CampaignsEmptyState } from "./ads-workspace";
import { HypothesisCampaignsEmptyState } from "./ads-workspace-hypotheses";

describe("advertising Russian copy", () => {
  it("renders the Russian campaigns empty state", () => {
    renderWithProviders(
      <I18nProvider initialLocale="ru" preloadedCatalogs={{ "ad-sales/common": ru }}>
        <CampaignsEmptyState />
        <HypothesisCampaignsEmptyState />
      </I18nProvider>,
    );
    expect(screen.getByText("Кампаний пока нет")).toBeInTheDocument();
    expect(screen.getByText("В этой гипотезе пока нет кампаний.")).toBeInTheDocument();
  });

  it("keeps each hypothesis campaign empty state translated", () => {
    expect(ru["ads.workspace.noCampaignsInHypothesis"]).toBe(
      "В этой гипотезе пока нет кампаний.",
    );
    expect(ru["ads.workspace.noCampaignsForChannel"]).toBe(
      "Для этого канала кампаний нет.",
    );
  });

  it("renders actual translated navigation and table headings on first render", () => {
    renderWithProviders(<I18nProvider initialLocale="ru" preloadedCatalogs={{ "ad-sales/common": ru }}>
      <AdsSectionTabs value="campaigns" />
      <AdCampaignsTable campaigns={[]} moneySettings={{}} rates={[]} showHypotheses={false} />
    </I18nProvider>);
    expect(screen.getByText("Рекламные кампании")).toBeInTheDocument();
    for (const name of ["Кампания", "Результаты", "Действия"]) expect(screen.getByRole("columnheader", { name })).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("ads.");
  });
});
