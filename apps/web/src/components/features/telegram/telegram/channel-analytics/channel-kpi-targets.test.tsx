import { screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { I18nProvider } from "@/providers/i18n-provider";
import { renderWithProviders } from "@/test/render-with-providers";
import { KpiTargetsInline } from "./channel-analytics-overview";

it.each([
  ["ru", /^до 1[.,]5/, /^от 3/],
  ["en", /^to 1[.,]5/, /^from 3/],
] as const)("names the CPA thresholds in the interface language (%s)", (locale, target, stop) => {
  renderWithProviders(<I18nProvider initialLocale={locale}>
    <KpiTargetsInline settings={{ targetCpa: "1.5", stopCpaFrom: "3", kpiCurrency: "EUR" } as never} />
  </I18nProvider>);
  expect(screen.getByText(target)).toBeInTheDocument();
  expect(screen.getByText(stop)).toBeInTheDocument();
});
