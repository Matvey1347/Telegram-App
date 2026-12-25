import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import type { TelegramAdProduct } from "@telegram-system/shared";
import { TestI18nProvider } from "@/test/render-with-i18n";
import { PostsUnderTopsNotice } from "./posts-under-tops-notice";

const postsUnderTops = vi.fn();
vi.mock("@/lib/api", () => ({
  telegramPublicationSchedulesApi: { postsUnderTops: (...args: unknown[]) => postsUnderTops(...args) },
}));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "w" } }) }));

it("checks the whole sale in one request and names the ad an ordinary post would push down", async () => {
  postsUnderTops.mockResolvedValue([{ channelId: "a", at: "2026-12-25T10:00:00.000Z", postAt: "2026-12-25T10:10:00.000Z" }]);
  const placement = { date: "2026-12-25", time: "12:00", timezone: "Europe/Kyiv", productId: "p" };
  const products = [{ id: "p", topDurationMinutes: 60 } as TelegramAdProduct];
  render(<QueryClientProvider client={new QueryClient()}><TestI18nProvider>
    <PostsUnderTopsNotice channels={[{ id: "a", title: "News" }, { id: "b", title: "City" }]}
      productsByChannelId={{ a: products, b: products }}
      placements={[{ ...placement, channelId: "a" }, { ...placement, channelId: "b" }, { ...placement, channelId: "b", productId: "" }]} />
  </TestI18nProvider></QueryClientProvider>);
  expect(await screen.findByRole("alert")).toHaveTextContent(/^News, 2026-12-25: .*12:10.*10/);
  expect(postsUnderTops.mock.calls).toEqual([[["a", "b"].map(channelId => ({ channelId, at: "2026-12-25T10:00:00.000Z", minutes: 60 }))]]);
});
