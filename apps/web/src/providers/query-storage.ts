import { createSyncStoragePersister } from "@tanstack/query-sync-storage-persister";
import type { QueryClient } from "@tanstack/react-query";
import { QUERY_PERSIST_STORAGE_KEY } from "@/lib/features/identity/auth";
import { isDashboardQuery } from "@/lib/features/telegram/persisted-calendar-query";
import { authKeys } from "@/lib/query-keys";

// v4 discards account shells from before the design migration.
export function workspaceCacheBuster(workspaceId: string | null) {
  return `cache-v4:workspace:${workspaceId ?? "none"}`;
}

export function createQueryStorage(queryClient: QueryClient, gatedStorage: Storage) {
  const storage = createSyncStoragePersister({
    storage: gatedStorage,
    key: QUERY_PERSIST_STORAGE_KEY,
    throttleTime: 1_000,
    // Retain the last server data, never the failed request or its headers.
    serialize: (snapshot) => JSON.stringify({
      ...snapshot,
      clientState: {
        ...snapshot.clientState,
        queries: snapshot.clientState.queries.map((entry) => isDashboardQuery(entry.queryKey)
          ? { ...entry, state: { ...entry.state, status: "success", error: null, fetchFailureReason: null } }
          : entry),
      },
    }),
  });
  return {
    ...storage,
    persistClient(snapshot: Parameters<typeof storage.persistClient>[0]) {
      // Capture the verified workspace before throttling, even after an in-app switch.
      const auth = queryClient.getQueryData<{ workspace?: { id: string } }>(authKeys.me());
      const id = auth?.workspace?.id;
      return storage.persistClient(id ? { ...snapshot, buster: workspaceCacheBuster(id) } : snapshot);
    },
  };
}
