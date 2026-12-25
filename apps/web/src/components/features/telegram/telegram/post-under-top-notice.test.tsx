import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import type { TelegramAdProduct } from "@telegram-system/shared";
import { TestI18nProvider } from "@/test/render-with-i18n";
import { PostUnderTopNotice } from "./post-under-top-notice";

const postUnderTop = vi.fn();
vi.mock("@/lib/api", () => ({
  telegramPublicationSchedulesApi: { postUnderTop: (...args: unknown[]) => postUnderTop(...args) },
}));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "w" } }) }));

it("says which ordinary post would push the sold ad down", async () => {
  postUnderTop.mockResolvedValue({ postAt: "2026-12-25T10:10:00.000Z" });
  render(<QueryClientProvider client={new QueryClient()}><TestI18nProvider>
    <PostUnderTopNotice channelName="News" products={[{ id: "p", topDurationMinutes: 60 } as TelegramAdProduct]}
      placement={{ channelId: "a", date: "2026-12-25", time: "12:00", timezone: "Europe/Kyiv", productId: "p" }} />
  </TestI18nProvider></QueryClientProvider>);
  expect(await screen.findByRole("alert")).toHaveTextContent(/News: .*12:10.*10/);
  expect(postUnderTop).toHaveBeenCalledWith("a", "2026-12-25T10:00:00.000Z", 60);
});
