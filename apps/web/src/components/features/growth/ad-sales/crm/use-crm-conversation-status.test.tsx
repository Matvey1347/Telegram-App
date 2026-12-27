import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CrmInboxConversationItem } from "@telegram-system/shared";
import type { CrmInboxData } from "@/lib/features/growth/crm-inbox-cache";
import { findInboxConversation } from "@/lib/features/growth/crm-inbox-cache";
import { crmSalesWorkflowApi } from "@/lib/features/growth/crm-sales-workflow-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { useCrmConversationStatus } from "./use-crm-conversation-status";

const dialog = (id: string): CrmInboxConversationItem => ({
  id, workspaceId: "workspace-a", contact: null,
  peer: { id: `peer-${id}`, telegramUserId: "1", username: null, firstName: "Anna", lastName: null, photoUrl: null },
  account: { id: "account-a", username: null, label: "Sales", photoUrl: null },
  state: "ACTIVE", lastMessageAt: "2026-10-20T12:00:00.000Z", lastInboundAt: null, lastOutboundAt: null,
  unreadCount: 0, ignoreInUnread: false, readState: "READ", lastMessage: null, clientStatus: "UNCLASSIFIED",
});

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData<CrmInboxData>(telegramCrmKeys.inboxConversationsList({ filter: "ALL" }),
    { pages: [{ items: [dialog("a")], nextCursor: null, hasMore: false }], pageParams: [null] });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { client, ...renderHook(() => useCrmConversationStatus("a"), { wrapper }) };
}

describe("useCrmConversationStatus", () => {
  it("asks for a choice on a shared contact and cancels without a second write", async () => {
    const request = vi.spyOn(crmSalesWorkflowApi, "setStatus").mockRejectedValue({ response: { status: 409, data: { code: "CRM_SHARED_CONTACT", details: { peerCount: 3, peerVersion: "a,b,c" } } } });
    const { result } = setup();
    act(() => result.current.mutate("LEADS"));
    await waitFor(() => expect(result.current.sharedChoice?.peerCount).toBe(3));
    act(() => result.current.cancelSharedChoice());
    expect(result.current.sharedChoice).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
  });
  it.each(["PERSON", "ALL"] as const)("sends the confirmed %s choice with the observed membership", async (choice) => {
    const request = vi.spyOn(crmSalesWorkflowApi, "setStatus")
      .mockRejectedValueOnce({ response: { status: 409, data: { code: "CRM_SHARED_CONTACT", details: { peerCount: 3, peerVersion: "a,b,c" } } } })
      .mockResolvedValueOnce({ conversationId: "a", contactId: null, manualStatus: "LEADS", attentionStatus: null } as never);
    const { result } = setup();
    act(() => result.current.mutate("LEADS"));
    await waitFor(() => expect(result.current.sharedChoice?.peerCount).toBe(3));
    act(() => result.current.confirmSharedChoice(choice));
    await waitFor(() => expect(request).toHaveBeenLastCalledWith("a", { manualStatus: "LEADS", sharedChoice: choice, peerVersion: "a,b,c" }));
    await waitFor(() => expect(result.current.sharedChoice).toBeNull());
    expect(result.current.isError).toBe(false);
  });
  it("shows the new status before the server answers", async () => {
    let finish!: (value: never) => void;
    vi.spyOn(crmSalesWorkflowApi, "setStatus").mockReturnValue(new Promise((resolve) => { finish = resolve as never; }));
    const { client, result } = setup();
    act(() => result.current.mutate("VP"));
    await waitFor(() => expect(findInboxConversation(client, "a")?.clientStatus).toBe("VP"));
    expect(result.current.isPending).toBe(true);
    finish(undefined as never);
  });

  it("rolls the status back when the server refuses", async () => {
    vi.spyOn(crmSalesWorkflowApi, "setStatus").mockRejectedValue(new Error("refused"));
    const { client, result } = setup();
    act(() => result.current.mutate("VP"));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(findInboxConversation(client, "a")?.clientStatus).toBe("UNCLASSIFIED");
    expect(findInboxConversation(client, "a")?.manualSalesStatus).toBeUndefined();
  });
  it.each([{ response: { status: 403 } }, { response: { status: 500 } }, new Error("offline")])("exposes unexpected errors for the user", async (error) => {
    vi.spyOn(crmSalesWorkflowApi, "setStatus").mockRejectedValue(error);
    const { result } = setup();
    act(() => result.current.mutate("VP"));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.sharedChoice).toBeNull();
  });
});

it("keeps live updates to other fields when a status write is rolled back", async () => {
  let fail!: (error: Error) => void;
  vi.spyOn(crmSalesWorkflowApi, "setStatus").mockReturnValue(new Promise((_, reject) => { fail = reject; }));
  const { client, result } = setup();
  act(() => result.current.mutate("VP"));
  await waitFor(() => expect(findInboxConversation(client, "a")?.clientStatus).toBe("VP"));
  const { patchInboxConversation } = await import("@/lib/features/growth/crm-inbox-cache");
  patchInboxConversation(client, "a", { unreadCount: 5 });
  fail(new Error("refused"));
  await waitFor(() => expect(result.current.isError).toBe(true));
  expect(findInboxConversation(client, "a")).toMatchObject({ clientStatus: "UNCLASSIFIED", unreadCount: 5 });
});

it("does not undo a concurrent archive when a status write is rolled back", async () => {
  let fail!: (error: Error) => void;
  vi.spyOn(crmSalesWorkflowApi, "setStatus").mockReturnValue(new Promise((_, reject) => { fail = reject; }));
  const { client, result } = setup();
  act(() => result.current.mutate("VP"));
  await waitFor(() => expect(findInboxConversation(client, "a")?.clientStatus).toBe("VP"));
  const { patchInboxConversation } = await import("@/lib/features/growth/crm-inbox-cache");
  patchInboxConversation(client, "a", { state: "ARCHIVED" });
  fail(new Error("refused"));
  await waitFor(() => expect(result.current.isError).toBe(true));
  const archived = client.getQueriesData<CrmInboxData>({ queryKey: telegramCrmKeys.inboxConversations() })
    .flatMap(([, data]) => data?.pages.flatMap((page) => page.items) ?? []).find((item) => item.id === "a");
  expect(archived?.state ?? "ARCHIVED").toBe("ARCHIVED");
});
