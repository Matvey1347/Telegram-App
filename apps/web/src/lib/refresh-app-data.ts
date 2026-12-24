import type { QueryClient } from "@tanstack/react-query";
import {
  clearPersistedQueryCache,
  isWorkspaceScopedQuery as isWorkspaceScoped,
} from "@/providers/query-provider";

const isContentQuery = (queryKey: QueryKey) =>
  !isShellQuery(queryKey) && isWorkspaceScoped(queryKey);

type QueryKey = readonly unknown[];

// Shell data (account, workspace list) is refetched in place so the header and
// workspace switcher do not blink; workspace-scoped data is reset instead.
function isShellQuery(queryKey: QueryKey) {
  const [root] = queryKey;
  return (
    root === "auth" || root === "workspaces" || root === "account-shell"
  );
}

/** Drops every cached workspace read, in memory and in the persisted cache. */
export function clearRefreshableCache(qc: QueryClient) {
  clearPersistedQueryCache();
  qc.removeQueries({
    predicate: (query) =>
      (isShellQuery(query.queryKey) || isWorkspaceScoped(query.queryKey)) &&
      query.getObserversCount() === 0,
  });
}

/**
 * Resets (not just invalidates) every workspace-scoped query, so mounted screens
 * fall back to their first-load skeleton until fresh data arrives. Rejects when a
 * refetch fails; the caller reports it.
 */
export async function reloadWorkspaceData(qc: QueryClient) {
  await qc.cancelQueries({
    predicate: (query) => isContentQuery(query.queryKey),
  });
  await qc.invalidateQueries({
    predicate: (query) => isShellQuery(query.queryKey),
    refetchType: "none",
  });
  await Promise.all([
    qc.resetQueries(
      { predicate: (query) => isContentQuery(query.queryKey) },
      { throwOnError: true },
    ),
    qc.refetchQueries(
      {
        predicate: (query) => isShellQuery(query.queryKey),
        type: "active",
      },
      { throwOnError: true },
    ),
  ]);
}
