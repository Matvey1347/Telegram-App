import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { CrmConversationMenu } from "./crm-conversation-menu";

vi.mock("./use-crm-conversation-status", () => ({ useCrmConversationStatus: () => ({
  isPending: false, isError: false, sharedChoice: { peerCount: 3 }, sharedChoiceError: false,
  cancelSharedChoice: vi.fn(), confirmSharedChoice: vi.fn(), mutate: vi.fn(),
}) }));
vi.mock("@/lib/features/growth/crm-inbox-api", () => ({ getCrmChatNotifications: vi.fn().mockResolvedValue(null), setCrmChatNotifications: vi.fn() }));

it("closes the chat menu while the shared status choice is open", () => {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <CrmConversationMenu id="dialog-1" canEdit point={{ x: 50, y: 50 }} onDismiss={vi.fn()} />
  </QueryClientProvider>);
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  expect(screen.queryByRole("menu", { name: "Действия с чатом" })).not.toBeInTheDocument();
});
