import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { crmChatActionsApi } from "@/lib/features/growth/crm-chat-actions-api";
import { CrmDeleteConversationDialog } from "./crm-delete-conversation-dialog";

vi.mock("./crm-sales-copy", () => ({ useCrmSalesCopy: () => (key: string) => key }));

afterEach(() => vi.restoreAllMocks());

function setup() {
  const onClose = vi.fn();
  const onConfirmed = vi.fn();
  render(<QueryClientProvider client={new QueryClient()}>
    <CrmDeleteConversationDialog id="c1" title="Chat" onClose={onClose} onConfirmed={onConfirmed} />
  </QueryClientProvider>);
  return { onClose, onConfirmed, user: userEvent.setup() };
}

it("shows the chat name and allows cancellation without deleting", async () => {
  const remove = vi.spyOn(crmChatActionsApi, "deleteHistory");
  const { onClose, user } = setup();
  expect(screen.getByText("Chat")).toBeVisible();
  expect(screen.getByText("crmThread.deleteConversationBody")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "common.cancel" }));
  expect(onClose).toHaveBeenCalledOnce();
  expect(remove).not.toHaveBeenCalled();
});

it("shows the body loader and disabled footer while deleting, then confirms", async () => {
  let finish!: (value: unknown) => void;
  vi.spyOn(crmChatActionsApi, "deleteHistory").mockReturnValue(new Promise((resolve) => { finish = resolve; }) as never);
  const { onConfirmed, user } = setup();
  await user.click(screen.getByRole("button", { name: "crmThread.deleteConversation" }));
  expect(await screen.findByRole("status", { name: "Processing" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "crmThread.deleteConversation" })).toBeDisabled();
  expect(screen.queryByText("crmThread.actionPending")).not.toBeInTheDocument();
  finish({ status: "CONFIRMED", conversationState: "DELETED", operationId: "o", conversationId: "c1" });
  await waitFor(() => expect(onConfirmed).toHaveBeenCalledWith("DELETED"));
});

it("keeps the window open without a loader when the deletion fails", async () => {
  vi.spyOn(crmChatActionsApi, "deleteHistory").mockResolvedValue({ status: "FAILED", operationId: "o", conversationId: "c1" } as never);
  const { onClose, onConfirmed, user } = setup();
  await user.click(screen.getByRole("button", { name: "crmThread.deleteConversation" }));
  expect(await screen.findByText("crmThread.deleteConversationFailed")).toBeInTheDocument();
  expect(screen.queryByRole("status", { name: "Processing" })).not.toBeInTheDocument();
  expect(onClose).not.toHaveBeenCalled();
  expect(onConfirmed).not.toHaveBeenCalled();
});
