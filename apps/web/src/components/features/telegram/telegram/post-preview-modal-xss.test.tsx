import { screen } from "@testing-library/react";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { describe, expect, it, vi } from "vitest";
import { TelegramPostPreviewModal } from "./post-preview-modal";

describe("TelegramPostPreviewModal formattedText sanitization", () => {
  it("renders no dangerous nodes for stored formattedText", async () => {
    render(
      <TelegramPostPreviewModal
        open
        onClose={vi.fn()}
        channelTitle="Channel"
        post={{
          id: "p1",
          telegramChannelId: "c1",
          telegramMessageId: "1",
          postDate: "2026-08-23T10:00:00.000Z",
          text: "t",
          formattedText: '<b>ok</b><img src=x onerror="alert(1)"><script>alert(2)</script>',
          imageUrls: [],
          hasMedia: false,
          manualOwnViews: 0,
          manualOwnReactions: 0,
          excludeFromAnalytics: false,
        } as never}
      />,
    );
    const bold = await screen.findByText("ok");
    expect(bold.tagName).toBe("B");
    expect(document.querySelector("img[src='x'],script,[onerror]")).toBeNull();
  });
});
