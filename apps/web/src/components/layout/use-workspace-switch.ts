"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { workspacesApi } from "@/lib/api";
import { workspaceKeys } from "@/lib/query-keys";
import {
  clearPersistedQueryCache,
  isWorkspaceScopedQuery,
} from "@/providers/query-provider";
import { pickDefaultWorkspaceId } from "./default-workspace";

const selectedWorkspaceStorageKey = "selected-workspace-id";

/** Workspace list, selected workspace and the cache-safe switch between workspaces. */
export function useWorkspaceSwitch() {
  const qc = useQueryClient();
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string>(() => {
    if (typeof window === "undefined") return "";
    return localStorage.getItem(selectedWorkspaceStorageKey) ?? "";
  });
  const { data: workspaces } = useQuery({
    queryKey: workspaceKeys.workspaces(),
    queryFn: workspacesApi.list,
  });

  useEffect(() => {
    if (!workspaces?.length) return;
    if (
      selectedWorkspaceId &&
      workspaces.some((workspace) => workspace.id === selectedWorkspaceId)
    )
      return;
    const nextWorkspaceId = pickDefaultWorkspaceId(workspaces);
    localStorage.setItem(selectedWorkspaceStorageKey, nextWorkspaceId);
    // Workspace list supplies the initial selected workspace fallback.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelectedWorkspaceId(nextWorkspaceId);
  }, [selectedWorkspaceId, workspaces]);

  const resetWorkspaceQueries = async () => {
    await qc.cancelQueries({
      predicate: (query) => isWorkspaceScopedQuery(query.queryKey),
    });
    await qc.resetQueries({
      predicate: (query) => isWorkspaceScopedQuery(query.queryKey),
    });
    qc.removeQueries({
      predicate: (query) =>
        isWorkspaceScopedQuery(query.queryKey) &&
        query.getObserversCount() === 0,
    });
  };

  const activeWorkspaceId = selectedWorkspaceId || workspaces?.[0]?.id || "";

  const switchWorkspace = async (workspaceId: string) => {
    if (!workspaceId || workspaceId === activeWorkspaceId) return;
    localStorage.setItem(selectedWorkspaceStorageKey, workspaceId);
    setSelectedWorkspaceId(workspaceId);
    clearPersistedQueryCache();
    await resetWorkspaceQueries();
    await qc.resetQueries({ queryKey: ["auth", "me"] });
    await qc.invalidateQueries({ queryKey: workspaceKeys.workspaces() });
  };

  return { workspaces, selectedWorkspaceId, activeWorkspaceId, switchWorkspace };
}
