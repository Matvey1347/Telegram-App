import type { CrmMessageListItem } from "@telegram-system/shared";
import { describe, expect, it } from "vitest";
import { toChatMessage } from "./crm-chat-adapter";
import { crmChatDayLabel } from "./crm-chat-day-label";
import { crmMessageOriginLabel } from "./crm-message-presentation";

const message = (patch: Partial<CrmMessageListItem>): CrmMessageListItem => ({
  id: "message-1",
  workspaceId: "workspace-1",
  conversationId: "conversation-1",
  telegramMessageId: "1",
  telegramMessageIdNumeric: 1,
  clientIdempotencyKey: null,
  mtprotoAccountId: "account-1",
  direction: "INBOUND",
  origin: "TELEGRAM_SYNC",
  sentByMemberId: null,
  text: "Hello",
  contentMetadata: null,
  sentAt: "2026-08-31T12:00:00.000Z",
  editedAt: null,
  readState: "READ",
  deliveryState: "SENT",
  createdAt: "2026-08-31T12:00:00.000Z",
  account: {
    id: "account-1",
    label: "Sales",
    username: "sales",
    photoUrl: null,
  },
  sentByMember: null,
  ...patch,
});

describe("crmMessageOriginLabel", () => {
  it("does not invent a Member for historical Telegram messages", () => {
    expect(crmMessageOriginLabel(message({ origin: "TELEGRAM_SYNC" }))).toBe(
      "Telegram history",
    );
  });

  it("labels system and attributed manual messages explicitly", () => {
    expect(crmMessageOriginLabel(message({ origin: "SYSTEM" }))).toBe("System");
    expect(
      crmMessageOriginLabel(
        message({
          origin: "MANUAL",
          sentByMember: {
            id: "member-1",
            name: "Alice",
            email: null,
            avatarPresentation: null,
          },
        }),
      ),
    ).toBe("Manual · Member: Alice");
  });
});

describe("CRM chat presentation", () => {
  it("labels calendar days in the local time zone", () => {
    const now = new Date(2026, 10, 28, 10);
    expect(crmChatDayLabel(new Date(2026, 10, 28, 1), now)).toBe("Today");
    expect(crmChatDayLabel(new Date(2026, 10, 27, 23), now)).toBe("Yesterday");
    expect(crmChatDayLabel(new Date(2026, 10, 25), now)).toBe("November 25");
    expect(crmChatDayLabel(new Date(2025, 10, 25), now)).toContain("2025");
  });

  it("maps public sources and Telegram actions into safe chat presentation", () => {
    const presentation = toChatMessage(message({
      contentMetadata: {
        forwarded: { username: "creative_bot", postId: 7 },
        inlineLinks: [[
          { text: "Open", url: "https://example.com", style: "success" },
          { text: "Unsafe link", url: "javascript:alert(1)" },
          { text: "Callback", telegramOnly: true },
        ]],
      },
    }));

    expect(presentation.forwardSource).toMatchObject({
      author: "@creative_bot",
      href: "https://t.me/creative_bot/7",
      icon: { url: "https://t.me/i/userpic/320/creative_bot.jpg" },
    });
    expect(presentation.inlineLinks).toEqual([[
      { text: "Open", url: "https://example.com", style: "success" },
      { text: "Callback", unavailableReason: "Available in Telegram" },
    ]]);
  });

  it("keeps the name of a private source without adding a link or avatar", () => {
    const presentation = toChatMessage(message({
      contentMetadata: { forwarded: { author: "Private sender", username: "private/redirect" } },
    }));

    expect(presentation.forwardSource).toEqual({
      author: "Private sender",
      label: "Forwarded from",
    });
  });
});
