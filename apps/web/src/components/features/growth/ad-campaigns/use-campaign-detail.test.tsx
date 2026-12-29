import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/providers/i18n-provider";
import { renderWithProviders } from "@/test/render-with-providers";
import { useCampaignDetail } from "./use-campaign-detail";

const api = vi.hoisted(() => ({ get: vi.fn(), retention: vi.fn(), recalculateAnalytics: vi.fn() }));
vi.mock("@/lib/api", async (original) => ({ ...(await original<object>()), adCampaignsApi: api }));
vi.mock("@/providers/finance-display-provider", () => ({ useFinanceValuationCurrency: () => "EUR" }));

function Recalculate() {
  const { recalcMutation } = useCampaignDetail("c1");
  return <button type="button" onClick={() => recalcMutation.mutate()}>go</button>;
}

describe("useCampaignDetail", () => {
  beforeEach(() => {
    api.get.mockResolvedValue({ id: "c1" });
    api.retention.mockResolvedValue({});
  });

  it.each([
    ["ru", "Не удалось пересчитать кампанию."],
    ["en", "Failed to recalculate campaign."],
  ] as const)("reports a failed recalculation in the interface language (%s)", async (locale, message) => {
    api.recalculateAnalytics.mockRejectedValue(new Error("network"));
    renderWithProviders(<I18nProvider initialLocale={locale}><Recalculate /></I18nProvider>);
    fireEvent.click(screen.getByRole("button", { name: "go" }));
    expect(await screen.findByText(message)).toBeInTheDocument();
  });
});
