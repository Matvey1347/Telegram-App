import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import colors from "./telegram-chat-colors.module.css";
import { ChatThread } from "./chat-thread";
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
      forwardSource: { author: "Creative Bot", href: "https://t.me/creative_bot/7", icon: { type: "image", id: "bot", name: "Creative Bot", url: "/bot.png" } },
      mediaBeforeText: true,
      attachments: [{ id: "photo", kind: "image", name: "Creative photo", url: "/photo.jpeg" }],
      inlineLinks: [[{ text: "See offer", url: "https://example.com/offer", style: "success" }, { text: "Unsafe action", url: "javascript:alert(1)" }, { text: "Bot action", unavailableReason: "Open in source app" }]],
    }} /></ul>);
    const source = screen.getByRole("link", { name: /Creative Bot/ });
    const caption = screen.getByText("Creative caption");
    const photo = screen.getByRole("link", { name: "Creative photo" });
    expect(source).toHaveAttribute("href", "https://t.me/creative_bot/7");
    expect(source.parentElement).toHaveClass("px-3");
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

  it("applies the CRM chat palette and keeps a private sender's name without an empty avatar", () => {
    const message = { presentation: "telegram", sentAt: "2026-11-25T13:00:00.000Z" } as const;
    render(<ChatThread presentation="telegram" capabilities={readOnly} messages={[
      { ...message, id: "in", direction: "incoming", text: "Incoming", forwardSource: { author: "Private sender", label: "Переслано от" } },
      { ...message, id: "out", direction: "outgoing", text: "Outgoing" },
    ]} />);
    expect(screen.getByRole("region", { name: "Message history" }).closest(`.${colors.thread}`)).not.toBeNull();
    const incoming = screen.getByRole("article", { name: "Incoming message" });
    expect(incoming).toHaveClass(colors.incoming);
    expect(within(incoming).getByText("Переслано от")).toBeInTheDocument();
    expect(within(incoming).getByText("Private sender")).toBeInTheDocument();
    expect(incoming.querySelector("img")).toBeNull();
    expect(screen.getByRole("article", { name: "Outgoing message" })).toHaveClass(colors.outgoing);
  });

  it("renders a picked reaction as a pill with the reactor avatar and removes it directly", () => {
    const message = {
      id: "message-with-reaction", direction: "outgoing", presentation: "telegram",
      text: "A visible message", sentAt: "2026-11-25T13:00:00.000Z",
      reactions: [{ emoji: "🔥", count: 1, chosen: true,
        reactorAvatar: { type: "image", id: "my-account", url: "/avatar.png" },
      }],
    } as const;
    const model = { ...message, reactions: [...message.reactions] };
    const onQuickReact = vi.fn();
    render(<ul><MessageBubble message={model} capabilities={{ ...readOnly, canReact: true }} actions={{ onQuickReact }} /></ul>);
    const reaction = screen.getByRole("button", { name: "🔥: 1", pressed: true });
    expect(reaction).toHaveClass(colors.reaction);
    expect(reaction.querySelector("img")).toHaveAttribute("src", "/avatar.png");
    expect(reaction.parentElement).toContainElement(reaction.closest("article")?.querySelector("time") ?? null);
    fireEvent.click(reaction);
    expect(onQuickReact).toHaveBeenCalledWith(model, "🔥");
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

  it("uses the provided day formatter independently of message actions", () => {
    render(<ChatThread capabilities={readOnly} formatDayLabel={(day) => `Day ${day.getDate()}`} messages={[
      { id: "msg", text: "Message", direction: "incoming", sentAt: new Date(2026, 10, 25, 12).toISOString() },
    ]} />);
    expect(screen.getByText("Day 25")).toBeInTheDocument();
  });
});

describe("CRM reply quote", () => {
  const base = { id: "reply", presentation: "telegram", direction: "outgoing", text: "My own answer", sentAt: "2026-11-25T13:00:00.000Z",
    replyTo: { id: "original", author: "Kutik", text: "Quoted original text" } } as const;

  it("shows the quoted text above the message's own text and jumps to the original", () => {
    const onJumpToReply = vi.fn();
    render(<ul><MessageBubble message={base} capabilities={readOnly} actions={{ onJumpToReply }} /></ul>);
    const quote = screen.getByRole("button", { name: /Quoted original text/ });
    expect(screen.getByText("Kutik")).toBeInTheDocument();
    expect(quote.compareDocumentPosition(screen.getByText("My own answer")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(quote);
    expect(onJumpToReply).toHaveBeenCalledWith("original");
  });

  it("expands a long quote in place when the original cannot be opened", () => {
    render(<ul><MessageBubble message={base} capabilities={readOnly} /></ul>);
    const quote = screen.getByRole("button", { name: /Quoted original text/ });
    expect(quote).toHaveAttribute("aria-expanded", "false");
    expect(quote).toHaveClass("line-clamp-3");
    expect(quote).not.toHaveClass("block");
    fireEvent.click(quote);
    expect(quote).toHaveAttribute("aria-expanded", "true");
    expect(quote).not.toHaveClass("line-clamp-3");
  });

  it("expands the quote through a real thread when the original is not in the loaded history", () => {
    render(<ChatThread presentation="telegram" capabilities={readOnly} messages={[base]} />);
    const quote = screen.getByRole("button", { name: /Quoted original text/ });
    fireEvent.click(quote);
    expect(quote).toHaveAttribute("aria-expanded", "true");
  });

  it("jumps instead of expanding when the original is loaded", () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    render(<ChatThread presentation="telegram" capabilities={readOnly} messages={[
      { ...base, id: "original", direction: "incoming", text: "Quoted original text", replyTo: null }, base,
    ]} />);
    const quote = screen.getAllByRole("button", { name: /Quoted original text/ })[0]!;
    fireEvent.click(quote);
    expect(scrollIntoView).toHaveBeenCalled();
    expect(quote).toHaveAttribute("aria-expanded", "false");
  });
});
