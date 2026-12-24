import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { workspacesApi } from "@/lib/api";
import { workspaceKeys } from "@/lib/query-keys";
import { clearPersistedQueryCache } from "@/providers/query-provider";
import { useWorkspaceSwitch } from "./use-workspace-switch";

vi.mock("@/lib/api", () => ({ workspacesApi: { list: vi.fn() } }));
vi.mock("@/providers/query-provider", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/providers/query-provider")>()),
  clearPersistedQueryCache: vi.fn(),
}));

const workspaces = [
  { id: "a", role: "member", memberCount: 1 },
  { id: "b", role: "owner", memberCount: 3 },
];

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, ...renderHook(() => useWorkspaceSwitch(), { wrapper }) };
}

describe("useWorkspaceSwitch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.mocked(workspacesApi.list).mockResolvedValue(workspaces as never);
  });

  it("falls back to the default workspace when the stored id is unknown", async () => {
    localStorage.setItem("selected-workspace-id", "gone");
    const { result } = setup();
    await waitFor(() => expect(result.current.selectedWorkspaceId).toBe("b"));
    expect(localStorage.getItem("selected-workspace-id")).toBe("b");
  });

  it("switches: stores id, clears persisted cache, drops other workspace data", async () => {
    localStorage.setItem("selected-workspace-id", "a");
    const { result, client } = setup();
    await waitFor(() => expect(result.current.workspaces).toBeDefined());
    client.setQueryData(["crm-manual", "a"], { leaked: true });
    client.setQueryData(["unrelated"], 1);
    await act(() => result.current.switchWorkspace("b"));
    expect(result.current.activeWorkspaceId).toBe("b");
    expect(localStorage.getItem("selected-workspace-id")).toBe("b");
    expect(clearPersistedQueryCache).toHaveBeenCalledTimes(1);
    expect(client.getQueryData(["crm-manual", "a"])).toBeUndefined();
    expect(client.getQueryData(["unrelated"])).toBe(1);
  });

  it("ignores empty and already-active workspace ids", async () => {
    localStorage.setItem("selected-workspace-id", "a");
    const { result } = setup();
    await waitFor(() => expect(result.current.workspaces).toBeDefined());
    await act(async () => {
      await result.current.switchWorkspace("");
      await result.current.switchWorkspace("a");
    });
    expect(clearPersistedQueryCache).not.toHaveBeenCalled();
  });

  it("keeps the fallback id and does not touch storage when the list request fails", async () => {
    vi.mocked(workspacesApi.list).mockRejectedValue(new Error("down"));
    const { result, client } = setup();
    await waitFor(() =>
      expect(client.getQueryState(workspaceKeys.workspaces())?.status).toBe("error"),
    );
    expect(result.current.workspaces).toBeUndefined();
    expect(result.current.activeWorkspaceId).toBe("");
    expect(localStorage.getItem("selected-workspace-id")).toBeNull();
  });
});
