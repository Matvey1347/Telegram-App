import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { CrmHistoryRepairButton } from "./crm-history-repair-button";

const succeed = vi.fn();
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ startOperation: () => ({ succeed }) }),
}));
vi.mock("@/lib/features/growth/crm-history-repair", () => ({
  repairCrmHistory: async () => ({ conversations: 1, scanned: 2, imported: 1, updated: 1, failed: 0 }),
}));

it("invalidates message history and conversation lists after a successful repair", async () => {
  const client = new QueryClient();
  const affected = [
    telegramCrmKeys.messagesInfinite("chat"),
    telegramCrmKeys.conversationDetail("chat"),
    telegramCrmKeys.conversationList({ accountId: "account" }),
    telegramCrmKeys.inboxConversationsList({ filter: "ALL" }),
    telegramCrmKeys.inboxList({ page: 1 }),
  ];
  for (const key of [...affected, telegramCrmKeys.settings()]) client.setQueryData(key, {});
  render(
    <QueryClientProvider client={client}>
      <CrmHistoryRepairButton accountIds={["account"]} disabled={false} />
    </QueryClientProvider>,
  );

  fireEvent.click(screen.getByRole("button", { name: "Repair message history" }));
  await waitFor(() => expect(succeed).toHaveBeenCalledOnce());
  for (const key of affected) expect(client.getQueryState(key)?.isInvalidated, key.join("/")).toBe(true);
  expect(client.getQueryState(telegramCrmKeys.settings())?.isInvalidated).toBe(false);
});
