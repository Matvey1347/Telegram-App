import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ChatThread, crmChatDayLabel } from "./chat-thread";
import { MessageBubble } from "./message-bubble";
import type { ChatCapabilities } from "./types";

const readOnly: ChatCapabilities = {
  canSend: false, canReply: false, canEdit: false, canDelete: false,
  canReact: false, canForward: false, canUpload: false, canSendVoice: false, canFormatText: false,
};

describe("CRM forwarded creatives", () => {
  it("shows the source and media before the caption and keeps safe buttons under it", () => {
    render(<ul><MessageBubble capabilities={readOnly} contextMenuOnly message={{
      id: "creative", presentation: "telegram", text: "Creative caption", direction: "outgoing",
      sentAt: "2026-11-25T13:00:00.000Z",
      forwardSource: { author: "Creative Bot", username: "creative_bot", postId: 7, icon: { type: "image", id: "bot", name: "Creative Bot", url: "/bot.png" } },
      mediaBeforeText: true,
      attachments: [{ id: "photo", kind: "image", name: "Creative photo", url: "/photo.jpeg" }],
      inlineLinks: [[{ text: "See offer", url: "https://example.com/offer", style: "success" }, { text: "Unsafe action", url: "javascript:alert(1)" }, { text: "Bot action", telegramOnly: true }]],
    }} /></ul>);
    const source = screen.getByRole("link", { name: /Creative Bot/ });
    const caption = screen.getByText("Creative caption");
    const photo = screen.getByRole("link", { name: "Creative photo" });
    expect(source).toHaveAttribute("href", "https://t.me/creative_bot/7");
    expect(source.compareDocumentPosition(photo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(photo.compareDocumentPosition(caption) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("link", { name: "See offer" })).toHaveAttribute("href", "https://example.com/offer");
    const button = screen.getByRole("link", { name: "See offer" });
    expect(button).toHaveAttribute("data-telegram-button-style", "success");
    expect(button.querySelector("svg")).toHaveClass("absolute", "right-1", "top-1");
    expect(caption.closest("article")?.parentElement).toContainElement(button);
    expect(caption.closest("article")?.parentElement).toHaveClass("w-[320px]");
    expect(screen.queryByRole("link", { name: "Unsafe action" })).not.toBeInTheDocument();
    expect(screen.getByText("Bot action").closest("[aria-disabled]")).toBeInTheDocument();
  });

  it("groups consecutive album messages while retaining their individual identities", () => {
    const message = { direction: "incoming", sentAt: "2026-11-25T13:00:00.000Z" } as const;
    render(<ChatThread capabilities={readOnly} messages={[
      { ...message, id: "one", text: "First image", albumId: "album-1" },
      { ...message, id: "two", text: "Second image", albumId: "album-1" },
      { ...message, id: "three", text: "Standalone" },
    ]} />);
    const album = screen.getByRole("list", { name: "Media album" });
    expect(within(album).getAllByRole("article")).toHaveLength(2);
    expect(album.querySelector('[data-message-id="two"]')).toHaveTextContent("Second image");
    expect(within(album).queryByText("Standalone")).not.toBeInTheDocument();
  });

  it("labels calendar days in the time zone used by the chat", () => {
    const now = new Date(2026, 10, 28, 10);
    expect(crmChatDayLabel(new Date(2026, 10, 28, 1), now)).toBe("Сегодня");
    expect(crmChatDayLabel(new Date(2026, 10, 27, 23), now)).toBe("Вчера");
    expect(crmChatDayLabel(new Date(2026, 10, 25), now)).toBe("25 ноября");
    expect(crmChatDayLabel(new Date(2025, 10, 25), now)).toContain("2025");
  });
});
