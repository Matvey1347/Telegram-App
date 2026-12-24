import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { clearRefreshableCache, reloadWorkspaceData } from "./refresh-app-data";

vi.mock("@/providers/query-provider", () => ({
  clearPersistedQueryCache: vi.fn(),
  isWorkspaceScopedQuery: (key: readonly unknown[]) =>
    key[0] === "telegram-channels" || key[0] === "account-shell",
}));

function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let version = 0;
  const queryFn = vi.fn(async () => `v${++version}`);
  const key = ["telegram-channels", "list"] as const;
  const observer = new QueryObserver(qc, { queryKey: key, queryFn });
  return { qc, queryFn, key, observer };
}

describe("manual refresh", () => {
  it("shows the loading state again and then fresh data for an active query", async () => {
    const { qc, queryFn, observer } = setup();
    const states: Array<[boolean, unknown]> = [];
    const unsubscribe = observer.subscribe((r) =>
      states.push([r.isLoading, r.data]),
    );
    await vi.waitFor(() => expect(observer.getCurrentResult().data).toBe("v1"));

    await reloadWorkspaceData(qc);

    expect(queryFn).toHaveBeenCalledTimes(2);
    expect(states).toContainEqual([true, undefined]);
    expect(observer.getCurrentResult().data).toBe("v2");
    expect(observer.getCurrentResult().isLoading).toBe(false);
    unsubscribe();
  });

  it("drops inactive workspace queries so they load fresh on next mount", async () => {
    const { qc } = setup();
    await qc.fetchQuery({ queryKey: ["telegram-channels", "other"], queryFn: async () => "old" });
    await qc.fetchQuery({ queryKey: ["unrelated"], queryFn: async () => "keep" });

    clearRefreshableCache(qc);

    expect(qc.getQueryData(["telegram-channels", "other"])).toBeUndefined();
    expect(qc.getQueryData(["unrelated"])).toBe("keep");
  });

  it("keeps header account data in place instead of resetting it", async () => {
    const { qc } = setup();
    await qc.fetchQuery({ queryKey: ["account-shell"], queryFn: async () => "me" });
    const observer = new QueryObserver(qc, { queryKey: ["account-shell"], queryFn: async () => "me2" });
    const unsubscribe = observer.subscribe(() => {});
    const seen: unknown[] = [];
    observer.subscribe((r) => seen.push(r.data));

    await reloadWorkspaceData(qc);

    expect(seen).not.toContain(undefined);
    unsubscribe();
  });

  it("rejects when a refetch fails so the caller can notify", async () => {
    const { qc, observer } = setup();
    const unsubscribe = observer.subscribe(() => {});
    await vi.waitFor(() => expect(observer.getCurrentResult().data).toBe("v1"));
    observer.setOptions({
      queryKey: ["telegram-channels", "list"],
      queryFn: async () => {
        throw new Error("boom");
      },
    });

    await expect(reloadWorkspaceData(qc)).rejects.toThrow("boom");
    unsubscribe();
  });
});
