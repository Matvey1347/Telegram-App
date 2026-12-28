import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { CrmConversationListItem, CrmMessageListItem } from "@telegram-system/shared";
import { beforeEach, expect, it, vi } from "vitest";
import { crmChatActionsApi } from "@/lib/features/growth/crm-chat-actions-api";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { I18nProvider } from "@/providers/i18n-provider";
import { CrmMessageThread } from "../crm-message-thread";

vi.mock("@/components/layout/v2/section-tabs", () => ({ useIsV2: () => true }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn(), setProgress: vi.fn(), clearProgress: vi.fn() }) }));

const conversation = { id: "chat", workspaceId: "workspace", contactId: "client", mtprotoAccountId: "account", historyExhausted: false, unreadCount: 0 } as CrmConversationListItem;
const row = { id: "m1", workspaceId: "workspace", conversationId: "chat", telegramMessageId: "9", telegramMessageIdNumeric: 9, mtprotoAccountId: "account",
  direction: "INBOUND", origin: "TELEGRAM_SYNC", text: "Saved", sentAt: "2026-12-20T10:00:00.000Z", createdAt: "2026-12-20T10:00:00.000Z",
  readState: "READ", deliveryState: "DELIVERED" } as CrmMessageListItem;
const imported = { conversationId: "chat", imported: 0, scanned: 1, nextBeforeTelegramMessageId: null, exhausted: true };

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(crmChatActionsApi, "capabilities").mockResolvedValue({ reactionEmoji: [], voiceMimeTypes: [] } as never);
  vi.spyOn(telegramCrmApi, "listMessages").mockResolvedValue({ items: [row], nextCursor: null, hasMore: false });
});

async function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  client.setQueryData(telegramCrmKeys.recentHistoryCheck("chat"), Date.now());
  render(<I18nProvider initialLocale="ru"><QueryClientProvider client={client}>
    <CrmMessageThread conversation={conversation} canSendManual={false} />
  </QueryClientProvider></I18nProvider>);
  await screen.findByText("Saved");
  await screen.findByRole("button", { name: "Загрузить более ранние" });
  return screen.getByRole("region", { name: "История сообщений" });
}
/** One movement of the wheel; each starts a new one. */
let now = 0;
const wheelUp = (history: HTMLElement) => {
  const event = new WheelEvent("wheel", { deltaY: -40, bubbles: true });
  Object.defineProperty(event, "timeStamp", { value: now += 1000 });
  fireEvent(history, event);
};

it("goes to Telegram only when a person scrolls, and never again after the end of the history", async () => {
  const importHistory = vi.spyOn(telegramCrmApi, "importHistory").mockResolvedValue(imported);
  const history = await mount();
  expect(importHistory).not.toHaveBeenCalled();
  wheelUp(history);
  wheelUp(history);
  await waitFor(() => expect(screen.queryByRole("button", { name: "Загрузить более ранние" })).toBeNull());
  wheelUp(history);
  expect(importHistory).toHaveBeenCalledTimes(1);
});

it("after a refusal from Telegram waits for Retry", async () => {
  const importHistory = vi.spyOn(telegramCrmApi, "importHistory").mockRejectedValueOnce(new Error("FLOOD_WAIT")).mockResolvedValue(imported);
  const history = await mount();
  wheelUp(history);
  expect(await screen.findByRole("alert")).toHaveTextContent("Более ранние сообщения не загрузились.");
  wheelUp(history);
  wheelUp(history);
  expect(importHistory).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
  await waitFor(() => expect(importHistory).toHaveBeenCalledTimes(2));
});

it("does not turn to Telegram when the saved page itself failed, and keeps the thread", async () => {
  const importHistory = vi.spyOn(telegramCrmApi, "importHistory").mockResolvedValue({ ...imported, exhausted: false, nextBeforeTelegramMessageId: 100 });
  vi.mocked(telegramCrmApi.listMessages).mockImplementation(async (_id, cursor) => {
    if (cursor) throw new Error("Down");
    return { items: [row], nextCursor: "older", hasMore: true };
  });
  const history = await mount();
  wheelUp(history);
  expect(await screen.findByRole("alert")).toHaveTextContent("Более ранние сообщения не загрузились.");
  expect(screen.getByText("Saved")).toBeInTheDocument();
  expect(importHistory).not.toHaveBeenCalled();
});
