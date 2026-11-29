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
  expect(screen.queryByRole("button", { name: /Sofia Test/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByLabelText("Filter by status"));
  fireEvent.click(screen.getByRole("button", { name: "Запланированные" }));
  fireEvent.change(screen.getByLabelText("Search clients and chats"), { target: { value: "@sofia" } });
  fireEvent.click(screen.getByRole("button", { name: /Sofia Test/ }));
  expect(onSelect).toHaveBeenCalledTimes(2);
  expect(screen.queryByText("Foreign")).not.toBeInTheDocument();
  expect(list).not.toHaveBeenCalled();
});
