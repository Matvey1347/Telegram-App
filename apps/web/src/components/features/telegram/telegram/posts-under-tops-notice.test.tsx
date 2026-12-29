import { render, screen, waitFor } from "@testing-library/react";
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
  postsUnderTops.mockResolvedValue([{ channelId: "a", at: "2026-12-25T10:00:00.000Z", postAt: "2026-12-25T10:10:00.000Z", postTitle: "Digest" }]);
  const placement = { date: "2026-12-25", time: "12:00", timezone: "Europe/Kyiv", productId: "p" };
  const products = [{ id: "p", topDurationMinutes: 60 } as TelegramAdProduct];
  render(<QueryClientProvider client={new QueryClient()}><TestI18nProvider>
    <PostsUnderTopsNotice channels={[{ id: "a", title: "News" }, { id: "b", title: "City" }]}
      productsByChannelId={{ a: products, b: products }}
      placements={[{ ...placement, channelId: "a" }, { ...placement, channelId: "b" }, { ...placement, channelId: "c", productId: "" }]} />
  </TestI18nProvider></QueryClientProvider>);
  expect(await screen.findByRole("alert")).toHaveTextContent(/^News, 2026-12-25: .*Digest.*12:10.*10/);
  expect(postsUnderTops.mock.calls).toEqual([[["a", "b"].map(channelId => ({ channelId, at: "2026-12-25T10:00:00.000Z", minutes: 60 }))]]);
});

it("checks the hours on top chosen for the ad, not those of its format", async () => {
  postsUnderTops.mockClear();
  postsUnderTops.mockResolvedValue([]);
  render(<QueryClientProvider client={new QueryClient()}><TestI18nProvider>
    <PostsUnderTopsNotice channels={[{ id: "a", title: "News" }]} productsByChannelId={{ a: [{ id: "p", topDurationMinutes: 60 } as TelegramAdProduct] }}
      placements={[{ channelId: "a", date: "2026-12-25", time: "12:00", timezone: "Europe/Kyiv", productId: "p", topMinutes: 180 }]} />
  </TestI18nProvider></QueryClientProvider>);
  await waitFor(() => expect(postsUnderTops).toHaveBeenCalledWith([{ channelId: "a", at: "2026-12-25T10:00:00.000Z", minutes: 180 }]));
});

const show = (extra = {}) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><TestI18nProvider>
  <PostsUnderTopsNotice channels={[{ id: "a", title: "News" }]} productsByChannelId={{ a: [] }}
    placements={[{ channelId: "a", date: "2026-12-25", time: "12:00", timezone: "Europe/Kyiv", productId: "", ...extra }]} />
</TestI18nProvider></QueryClientProvider>);

it("says that a post already stands at this very time, also for an ad without a format", async () => {
  postsUnderTops.mockClear();
  postsUnderTops.mockResolvedValue([{ channelId: "a", at: "2026-12-25T10:00:00.000Z", postAt: "2026-12-25T10:00:00.000Z", postTitle: "Digest" }]);
  show();
  expect(await screen.findByRole("alert")).toHaveTextContent('News, 2026-12-25: another post "Digest" is already at 12:00');
  expect(postsUnderTops).toHaveBeenCalledWith([{ channelId: "a", at: "2026-12-25T10:00:00.000Z", minutes: 1 }]);
});

it("stays silent when the read fails", async () => {
  postsUnderTops.mockClear();
  postsUnderTops.mockRejectedValue(new Error("offline"));
  show();
  await waitFor(() => expect(postsUnderTops).toHaveBeenCalled());
  expect(screen.queryByRole("alert")).toBeNull();
});

it("does not ask about a placement sold with a post that is already out", async () => {
  postsUnderTops.mockClear();
  show({ telegramPostId: "out" });
  await Promise.resolve();
  expect(postsUnderTops).not.toHaveBeenCalled();
});
