import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CrmInboxConversationItem } from "@telegram-system/shared";
import * as inboxApi from "@/lib/features/growth/crm-inbox-api";
import { findInboxConversation, type CrmInboxData } from "@/lib/features/growth/crm-inbox-cache";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { useCrmConversationArchive } from "./use-crm-conversation-archive";

const pushToast = vi.hoisted(() => vi.fn());
vi.mock("@/providers/toast-provider", () => ({ useOptionalAppToast: () => ({ pushToast }) }));
vi.mock("@/lib/features/growth/crm-inbox-api", () => ({ setCrmConversationArchive: vi.fn() }));

const dialog = { id: "a", workspaceId: "w", contact: null, state: "ACTIVE", unreadCount: 0, clientStatus: "UNCLASSIFIED",
  peer: { id: "p", telegramUserId: "1", username: null, firstName: "Anna", lastName: null, photoUrl: null } } as unknown as CrmInboxConversationItem;

function setup() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const active = telegramCrmKeys.inboxConversationsList({ filter: "ALL" });
  client.setQueryData<CrmInboxData>(active, { pages: [{ items: [dialog], nextCursor: null, hasMore: false }], pageParams: [null] });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { client, active, ...renderHook(() => useCrmConversationArchive(), { wrapper }) };
}

describe("useCrmConversationArchive", () => {
  it("removes the dialog from the active list at once", async () => {
    vi.mocked(inboxApi.setCrmConversationArchive).mockReturnValue(new Promise(() => {}));
    const { client, active, result } = setup();
    act(() => result.current.mutate({ id: "a", archived: false }));
    await waitFor(() => expect(client.getQueryData<CrmInboxData>(active)?.pages[0].items).toEqual([]));
  });

  it("puts the dialog back when the server refuses", async () => {
    let fail!: (error: Error) => void;
    vi.mocked(inboxApi.setCrmConversationArchive).mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    const { client, active, result } = setup();
    act(() => result.current.mutate({ id: "a", archived: false }));
    await waitFor(() => expect(client.getQueryData<CrmInboxData>(active)?.pages[0].items).toEqual([]));
    fail(new Error("refused"));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(pushToast).toHaveBeenCalledWith("Could not change the chat archive.", "error");
    // The refetch of the (unmounted) list is what restores a removed row; the rollback itself marks it stale.
    expect(client.getQueryState(active)?.isInvalidated).toBe(true);
    expect(findInboxConversation(client, "a")?.state ?? "ACTIVE").toBe("ACTIVE");
  });
});
