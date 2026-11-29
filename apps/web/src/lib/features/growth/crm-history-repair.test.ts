import { afterEach, expect, it, vi } from "vitest";
import { repairCrmHistory } from "./crm-history-repair";
import { telegramCrmApi } from "./telegram-crm-api";

afterEach(() => vi.restoreAllMocks());

it("hydrates all pages, preserves checkpoints and reports a nonadvancing dialog separately", async () => {
  vi.spyOn(telegramCrmApi, "listConversations").mockResolvedValue({
    items: [{ id: "dialog-a" }, { id: "dialog-b" }], pagination: { hasNextPage: false },
  } as Awaited<ReturnType<typeof telegramCrmApi.listConversations>>);
  const page = vi.spyOn(telegramCrmApi, "importHistory").mockImplementation(async (id, body) => {
    if (id === "dialog-b") return { conversationId: id, scanned: 0, imported: 0, nextBeforeTelegramMessageId: null, exhausted: false };
    if (!body.beforeTelegramMessageId) return { conversationId: id, scanned: 100, imported: 1, updated: 4, nextBeforeTelegramMessageId: 42, exhausted: false };
    return { conversationId: id, scanned: 6, imported: 0, updated: 1, nextBeforeTelegramMessageId: null, exhausted: true };
  });
  const signal = new AbortController().signal;
  const progress = vi.fn();
  await expect(repairCrmHistory(["account"], signal, progress)).resolves.toEqual({
    conversations: 1, scanned: 106, imported: 1, updated: 5, failed: 1,
  });
  expect(page).toHaveBeenNthCalledWith(2, "dialog-a", { recent: true, beforeTelegramMessageId: 42, limit: 100 }, signal);
  expect(progress).toHaveBeenLastCalledWith(2, 2);
});
