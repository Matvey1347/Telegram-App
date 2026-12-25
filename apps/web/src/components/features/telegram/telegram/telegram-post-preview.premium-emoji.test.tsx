import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, expect, it, vi, type MockInstance } from "vitest";
import { telegramChannelsApi } from "@/lib/api";
import { renderWithI18n } from "@/test/render-with-i18n";
import { TelegramPostPreview } from "./telegram-post-preview";

const packs = [{
  id: "pack", shortName: "team", title: "Team", telegramLink: "https://t.me/addemoji/team",
  emojis: [{
    id: "emoji", documentId: "123", alt: "⭐", kind: "STATIC" as const, mimeType: "image/webp", isFree: true,
    needsRepainting: false, position: 0, assetUrl: "https://cdn.test/star.webp", renderAssetUrl: null,
  }],
}];
let request: MockInstance<typeof telegramChannelsApi.customEmojiPacks>;

/** As the board, the promo cards and the import show it: no page passes the packs. */
function preview(props: Partial<ComponentProps<typeof TelegramPostPreview>>) {
  return renderWithI18n(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TelegramPostPreview channelTitle="Channel" text="Plain news ⭐" imageUrls={[]} {...props} />
    </QueryClientProvider>,
  ).container;
}

beforeEach(() => { request = vi.spyOn(telegramChannelsApi, "customEmojiPacks").mockResolvedValue({ packs }); });

it("draws the premium emoji of the text", async () => {
  const container = preview({ text: "![⭐](tg://emoji?id=123) News" });
  await waitFor(() => expect(container.querySelector(".tg-custom-emoji > img"))
    .toHaveAttribute("src", "https://cdn.test/star.webp"));
});

it("draws the premium icon of a button", async () => {
  const container = preview({
    buttonRows: [[{ text: "Open", url: "https://example.test", style: "default", iconCustomEmojiId: "123" }]],
  });
  await waitFor(() => expect(container.querySelector("[data-testid=telegram-inline-keyboard-preview] img"))
    .toHaveAttribute("src", "https://cdn.test/star.webp"));
});

/** Imported from Telegram: the text is plain, the emoji and the formatting are only in the HTML. */
const imported = {
  text: "⭐ Big news here",
  formattedHtml: '<tg-emoji emoji-id="123">⭐</tg-emoji> <b>Big news</b> <a href="https://example.test">here</a><img src=x onerror="alert(1)">',
};

it("draws the premium emoji of an imported post and keeps its formatting", async () => {
  const body = preview(imported).querySelector(".telegram-preview-text")!;
  await waitFor(() => expect(body.querySelector(".tg-custom-emoji > img"))
    .toHaveAttribute("src", "https://cdn.test/star.webp"));
  expect(body.querySelector("b")).toHaveTextContent("Big news");
  expect(body.querySelector("a")).toHaveAttribute("href", "https://example.test");
  expect(body.querySelector("[onerror]")).toBeNull();
});

it("keeps the symbol and the formatting of an imported post when its pack is not added", async () => {
  request.mockResolvedValue({ packs: [] });
  const body = preview(imported).querySelector(".telegram-preview-text")!;
  await waitFor(() => expect(request).toHaveBeenCalledOnce());
  expect(body.querySelector(".tg-custom-emoji")).toHaveTextContent("⭐");
  expect(body.querySelector("b")).toHaveTextContent("Big news");
});

it("asks for nothing without premium emoji or when the page passed the packs", () => {
  expect(preview({}).textContent).toContain("Plain news ⭐");
  const passed = preview({ text: "![⭐](tg://emoji?id=123) News", customEmojiPacks: packs });
  expect(passed.querySelector(".tg-custom-emoji > img")).not.toBeNull();
  expect(request).not.toHaveBeenCalled();
});

it("keeps the ordinary symbol when the packs do not load", async () => {
  request.mockRejectedValue(new Error("offline"));
  const container = preview({ text: "![⭐](tg://emoji?id=123) News" });
  await waitFor(() => expect(request).toHaveBeenCalled());
  expect(container.querySelector(".tg-custom-emoji")).toHaveTextContent("⭐");
});
