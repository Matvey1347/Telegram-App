import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { toChatMessage } from "./crm-chat-adapter";
import { CrmCopyMessageLinks } from "./crm-copy-message-links";

it("copies a message link on click and confirms the copy", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  render(<CrmCopyMessageLinks><a href="https://example.com/invite">Invite</a></CrmCopyMessageLinks>);
  fireEvent.click(screen.getByRole("link", { name: "Invite" }));
  expect(writeText).toHaveBeenCalledWith("https://example.com/invite");
  expect(await screen.findByRole("status")).toHaveTextContent("Copied");
  vi.unstubAllGlobals();
});

it("reports a clipboard failure instead of claiming the link was copied", async () => {
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) } });
  render(<CrmCopyMessageLinks><a href="https://example.com">Example</a></CrmCopyMessageLinks>);
  fireEvent.click(screen.getByRole("link", { name: "Example" }));
  expect(await screen.findByRole("status")).toHaveTextContent("Could not copy");
  vi.unstubAllGlobals();
});

it("copies Telegram URL entities rendered in a CRM message", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  const model = toChatMessage({ id: "m", conversationId: "c", direction: "INBOUND", origin: "TELEGRAM_SYNC", text: "https://example.com", deliveryState: "SENT", sentAt: "2026-01-01T00:00:00Z", contentMetadata: { entities: [{ type: "url", offset: 0, length: 19 }] } } as never);
  render(<>{model.content}</>);
  fireEvent.click(screen.getByRole("link", { name: "https://example.com" }));
  expect(writeText).toHaveBeenCalledWith("https://example.com");
  expect(await screen.findByRole("status")).toHaveTextContent("Copied");
  vi.unstubAllGlobals();
});

it.each(["MANUAL", "TELEGRAM_SYNC"] as const)("copies URLs in %s messages without Telegram entities", async (origin) => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  const model = toChatMessage({ id: "m", conversationId: "c", direction: "INBOUND", origin, text: "See https://example.com/invite", deliveryState: "SENT", sentAt: "2026-01-01T00:00:00Z" } as never);
  render(<>{model.content}</>);
  fireEvent.click(screen.getByRole("link", { name: "https://example.com/invite" }));
  expect(writeText).toHaveBeenCalledWith("https://example.com/invite");
  vi.unstubAllGlobals();
});

it("copies the destination of a text link and keeps untrusted text inert", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  const model = toChatMessage({ id: "m", conversationId: "c", direction: "INBOUND", origin: "TELEGRAM_SYNC", text: "Invite <img src=x>", deliveryState: "SENT", sentAt: "2026-01-01T00:00:00Z", contentMetadata: { entities: [{ type: "textUrl", offset: 0, length: 6, url: "https://example.com/?a=1&b=2" }] } } as never);
  render(<>{model.content}</>);
  fireEvent.click(screen.getByRole("link", { name: "Invite" }));
  expect(writeText).toHaveBeenCalledWith("https://example.com/?a=1&b=2");
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
  vi.unstubAllGlobals();
});

it("copies a plain URL when Telegram supplies an empty entity list", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  const model = toChatMessage({ id: "m", conversationId: "c", direction: "INBOUND", origin: "TELEGRAM_SYNC", text: "https://example.com", deliveryState: "SENT", sentAt: "2026-01-01T00:00:00Z", contentMetadata: { entities: [] } } as never);
  render(<>{model.content}</>);
  fireEvent.click(screen.getByRole("link", { name: "https://example.com" }));
  expect(writeText).toHaveBeenCalledWith("https://example.com");
  vi.unstubAllGlobals();
});

it.each([
  ['See "https://example.com/invite"', "https://example.com/invite"],
  ["See **https://example.com/#section**", "https://example.com/#section"],
])("copies the exact URL from formatted text: %s", (text, address) => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  const model = toChatMessage({ id: "m", conversationId: "c", direction: "OUTBOUND", origin: "MANUAL", text, deliveryState: "SENT", sentAt: "2026-01-01T00:00:00Z" } as never);
  render(<>{model.content}</>);
  fireEvent.click(screen.getByRole("link"));
  expect(writeText).toHaveBeenCalledWith(address);
  vi.unstubAllGlobals();
});

it.each([
  ["See **https://example.com/#section**.", "https://example.com/#section", "MANUAL", undefined],
  ["See (https://example.com/invite)", "https://example.com/invite", "TELEGRAM_SYNC", { entities: [] }],
  ["See (https://example.com/a(b))", "https://example.com/a(b)", "TELEGRAM_SYNC", { entities: [] }],
] as const)("copies exact URLs before surrounding punctuation: %s", (text, address, origin, contentMetadata) => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  const model = toChatMessage({ id: "m", conversationId: "c", direction: "INBOUND", origin, text, deliveryState: "SENT", sentAt: "2026-01-01T00:00:00Z", contentMetadata } as never);
  render(<>{model.content}</>);
  fireEvent.click(screen.getByRole("link"));
  expect(writeText).toHaveBeenCalledWith(address);
  vi.unstubAllGlobals();
});
