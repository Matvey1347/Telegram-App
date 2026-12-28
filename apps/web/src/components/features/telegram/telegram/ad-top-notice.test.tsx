import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { TestI18nProvider } from "@/test/render-with-i18n";
import { AdTopNotice, adTopWarning } from "./ad-top-notice";

const adTop = vi.fn();
vi.mock("@/lib/api", () => ({
  telegramPublicationSchedulesApi: { adTop: (...args: unknown[]) => adTop(...args) },
}));
// A member without dashboard.view still gets the warning.
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ workspace: { id: "w", access: { isOwner: false, permissionKeys: [] } } }),
}));

it("says when the ad went out and how long it was on top", () => {
  const at = "2026-12-28T10:10:00.000Z";
  expect(adTopWarning("2026-12-25T10:00:00.000Z", at, "Europe/Kyiv", true)).toBe(
    "В 12:00 стоит реклама, она простоит в топе 4330 мин",
  );
  expect(adTopWarning(null, at, "Europe/Kyiv", true)).toBeNull();
});

it("asks only for the top of this channel at the chosen time", async () => {
  adTop.mockResolvedValue({ startedAt: "2026-12-25T10:00:00.000Z" });
  render(<QueryClientProvider client={new QueryClient()}><TestI18nProvider>
    <AdTopNotice channelId="a" at="2026-12-25T10:10:00.000Z" zone="Europe/Kyiv" />
  </TestI18nProvider></QueryClientProvider>);
  expect(await screen.findByRole("alert")).toHaveTextContent(/12:00.*10/);
  expect(adTop).toHaveBeenCalledWith("a", "2026-12-25T10:10:00.000Z");
});
