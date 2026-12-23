import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { telegramAdSalesApi } from "@/lib/api";
import { invalidateTelegramAdSalesDerivedQueries } from "@/lib/features/growth/telegram-ad-sales-query";
import { I18nProvider } from "@/providers/i18n-provider";
import { AdSalesKindStats } from "./ad-sales-kind-stats";

function open(summary: Record<string, unknown>) {
  const api = vi.spyOn(telegramAdSalesApi, "analyticsSummary").mockResolvedValue(summary as never);
  const client = new QueryClient();
  render(<QueryClientProvider client={client}><I18nProvider initialLocale="ru"><AdSalesKindStats /></I18nProvider></QueryClientProvider>);
  return { api, client };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("leads vs advertising statistics", () => {
  it("shows leads apart from ad placements over all deals and refreshes after a deal is saved", async () => {
    const { api, client } = open({ leadsCount: 14, leadDealsCount: 2, adPlacementsCount: 5 });
    const stats = await screen.findByTestId("ad-sales-kind-stats");
    expect(stats.textContent).toBe("Заявки14Сделок на заявки2Рекламных размещений5");
    expect(api).toHaveBeenCalledWith(expect.objectContaining({ allTime: true }));
    // What every deal mutation (create, edit, pay, delete) calls.
    await invalidateTelegramAdSalesDerivedQueries(client, { analytics: true });
    await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
  });

  it("stays hidden while there are no lead deals", async () => {
    const { api } = open({ leadsCount: 0, leadDealsCount: 0, adPlacementsCount: 5 });
    await waitFor(() => expect(api).toHaveBeenCalled());
    expect(screen.queryByTestId("ad-sales-kind-stats")).toBeNull();
  });
});
