import { expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { crmChatActionsApi } from "./crm-chat-actions-api";

/**
 * The web can be newer than a frozen API. The old route `delete-history` erased
 * the history in Telegram itself, so removing a chat must use a route that an
 * old API does not know and simply rejects.
 */
it("removes a chat through a route an older API cannot mistake for erasing Telegram history", async () => {
  const post = vi.spyOn(api, "post").mockResolvedValue({ data: { status: "CONFIRMED" } } as never);
  await crmChatActionsApi.deleteHistory("chat 1", { operationId: "op" });
  expect(post.mock.calls[0][0]).toBe("/telegram-crm/conversations/chat%201/remove");
  expect(post.mock.calls[0][0]).not.toContain("delete-history");
  post.mockRestore();
});
