import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import type { DashboardAdPlacement } from "@telegram-system/shared";
import { TestI18nProvider } from "@/test/render-with-i18n";
import { AdTopNotice, adTopWarning } from "./ad-top-notice";

const dashboardCalendar = vi.fn();
vi.mock("@/lib/api", () => ({
  telegramPublicationSchedulesApi: { dashboardCalendar: (...args: unknown[]) => dashboardCalendar(...args) },
}));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "w", access: { isOwner: true } } }) }));

const ad = {
  id: "ad", channelId: "a", scheduledAt: "2026-12-25T10:00:00.000Z", publishedAt: null, deletedAt: null, topMinutes: 60,
} as DashboardAdPlacement;
const warn = (at: string, ads = [ad], channel = "a") =>
  adTopWarning(ads, channel, `2026-12-25T${at}:00.000Z`, "Europe/Kyiv", true);

it("warns only inside the sold time of the same channel", () => {
  expect(warn("10:10")).toBe("В 12:00 стоит реклама, она простоит в топе 10 мин");
  expect(warn("10:59")).toContain("59 мин");
  expect(warn("11:00")).toBeNull();
  expect(warn("09:59")).toBeNull();
  expect(warn("10:10", [ad], "b")).toBeNull();
  expect(warn("11:30", [{ ...ad, topMinutes: 120 }])).toContain("90 мин");
  expect(warn("10:10", [{ ...ad, topMinutes: null }])).toBeNull();
  expect(warn("10:10", [{ ...ad, deletedAt: "2026-12-25T10:05:00.000Z" }])).toBeNull();
});

it("reads the ads around the chosen time", async () => {
  dashboardCalendar.mockResolvedValue({ placements: [ad] });
  render(<QueryClientProvider client={new QueryClient()}><TestI18nProvider>
    <AdTopNotice channelId="a" at="2026-12-25T10:10:00.000Z" zone="Europe/Kyiv" />
  </TestI18nProvider></QueryClientProvider>);
  expect(await screen.findByRole("alert")).toHaveTextContent(/12:00.*10/);
  expect(dashboardCalendar).toHaveBeenCalledWith(["a"], { from: "2026-12-24T00:00:00.000Z", to: "2026-12-27T00:00:00.000Z" });
});
