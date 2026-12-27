import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import type { CrmInboxConversationItem } from "@telegram-system/shared";
import { afterEach, expect, it, vi } from "vitest";
import * as inboxApi from "@/lib/features/growth/crm-inbox-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { CrmForwardRecipients, CrmQuickForwardRecipients } from "./crm-forward-recipients";

afterEach(() => vi.restoreAllMocks());

it("uses loaded Inbox contacts for both selection paths without requesting the same list", () => {
  const list = vi.spyOn(inboxApi, "listCrmInboxConversations");
  const client = new QueryClient();
  const eligible = { id: "destination", workspaceId: "workspace", state: "ACTIVE", clientStatus: "SCHEDULED",
    contact: { displayName: "Sofia Test" }, account: { id: "account" }, peer: { id: "peer", username: "sofia" },
  } as CrmInboxConversationItem;
  client.setQueryData(telegramCrmKeys.inboxConversationsList({ filter: "ALL", limit: 100 }), {
    pages: [{ items: [eligible, { ...eligible, id: "foreign", workspaceId: "foreign", contact: { displayName: "Foreign" } }], hasMore: false }],
    pageParams: [null],
  });
  const onSelect = vi.fn();
  const props = { sourceId: "source", workspaceId: "workspace", accountId: "account", onSelect };
  const { rerender } = render(<QueryClientProvider client={client}><CrmQuickForwardRecipients {...props} /></QueryClientProvider>);
  fireEvent.click(screen.getByRole("menuitem", { name: /Sofia Test/ }));
  expect(onSelect).toHaveBeenLastCalledWith("destination");

  rerender(<QueryClientProvider client={client}><CrmForwardRecipients {...props} /></QueryClientProvider>);
  fireEvent.click(screen.getByLabelText("Filter by status"));
  fireEvent.click(screen.getByRole("button", { name: "Без статуса" }));
  expect(screen.queryByRole("option", { name: /Sofia Test/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByLabelText("Filter by status"));
  fireEvent.click(screen.getByRole("button", { name: "Запланированные" }));
  fireEvent.change(screen.getByLabelText("Search clients and chats"), { target: { value: "@sofia" } });
  fireEvent.click(screen.getByRole("option", { name: /Sofia Test/ }));
  expect(onSelect).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Forward" }));
  expect(onSelect).toHaveBeenCalledTimes(2);
  expect(screen.queryByText("Foreign")).not.toBeInTheDocument();
  expect(list).not.toHaveBeenCalled();
});

it("automatically loads the remaining pages and searches them without new requests", async () => {
  const list = vi.spyOn(inboxApi, "listCrmInboxConversations");
  const recipient = {
    id: "destination", workspaceId: "workspace", state: "ACTIVE", clientStatus: "INTERESTED",
    contact: { displayName: "Last page recipient" }, account: { id: "account" },
    peer: { id: "peer", username: "later" }, unreadCount: 0,
  } as CrmInboxConversationItem;
  list.mockResolvedValueOnce({ items: [], hasMore: true, nextCursor: "older" })
    .mockResolvedValueOnce({ items: [recipient], hasMore: false, nextCursor: null });
  const client = new QueryClient();
  const onSelect = vi.fn();
  const props = { sourceId: "source", workspaceId: "workspace", accountId: "account", onSelect };
  const { rerender } = render(<QueryClientProvider client={client}><CrmForwardRecipients {...props} /></QueryClientProvider>);
  expect(await screen.findByRole("option", { name: /Last page recipient/ })).toBeVisible();
  expect(list.mock.calls.map(([, cursor]) => cursor)).toEqual([null, "older"]);
  expect(screen.queryByRole("button", { name: /load more/i })).not.toBeInTheDocument();
  rerender(<QueryClientProvider client={client}><CrmForwardRecipients key="reopened" {...props} /></QueryClientProvider>);
  fireEvent.change(screen.getByLabelText("Search clients and chats"), { target: { value: "@later" } });
  fireEvent.click(screen.getByRole("option", { name: /Last page recipient/ }));
  expect(onSelect).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Forward" }));
  expect(onSelect).toHaveBeenCalledExactlyOnceWith("destination");
  expect(list).toHaveBeenCalledTimes(2);
});

it("retries a failed next page without reloading the cached first page", async () => {
  const list = vi.spyOn(inboxApi, "listCrmInboxConversations");
  list.mockResolvedValueOnce({ items: [], hasMore: true, nextCursor: "older" })
    .mockRejectedValueOnce(new Error("Connection lost"))
    .mockResolvedValueOnce({ items: [], hasMore: false, nextCursor: null });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><CrmForwardRecipients
    workspaceId="workspace" accountId="account" sourceId="source" onSelect={vi.fn()} />
  </QueryClientProvider>);
  fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
  expect(await screen.findByText("No matching conversations.")).toBeVisible();
  expect(list.mock.calls.map(([, cursor]) => cursor)).toEqual([null, "older", "older"]);
});

it("never names a client «Заливы» in the classic design", () => {
  const client = new QueryClient();
  const item = { id: "destination", workspaceId: "workspace", state: "ACTIVE", clientStatus: "LEADS",
    contact: { displayName: "Sofia Test" }, account: { id: "account" }, peer: { id: "peer", username: "sofia" }, unreadCount: 0,
  } as CrmInboxConversationItem;
  client.setQueryData(telegramCrmKeys.inboxConversationsList({ filter: "ALL", limit: 100 }), { pages: [{ items: [item], hasMore: false }], pageParams: [null] });
  const props = { sourceId: "source", workspaceId: "workspace", accountId: "account", onSelect: vi.fn() };
  const { rerender } = render(<QueryClientProvider client={client}><CrmQuickForwardRecipients {...props} /></QueryClientProvider>);
  expect(screen.getByRole("menuitem", { name: /Sofia Test/ })).not.toHaveTextContent("Заливы");
  rerender(<QueryClientProvider client={client}><CrmForwardRecipients {...props} /></QueryClientProvider>);
  expect(screen.getByRole("option", { name: /Sofia Test/ })).not.toHaveTextContent("Заливы");
});
