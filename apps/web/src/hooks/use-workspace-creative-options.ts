"use client";

import { useQueries } from "@tanstack/react-query";
import type { CreativeSection, WorkspaceCreative } from "@telegram-system/shared";
import { workspaceCreativesApi } from "@/lib/features/workspace/workspace-creatives-api";
import { useAppShellWorkspace } from "@/providers/app-shell-workspace";

const sections: CreativeSection[] = ["good", "attempt", "bad"];

/** All saved creatives, the good ones first, for a select. A window drawn outside the app shell names its workspace itself. */
export function useWorkspaceCreativeOptions(windowWorkspaceId?: string | null) {
  const shellWorkspaceId = useAppShellWorkspace()?.workspaceId;
  const workspaceId = windowWorkspaceId || shellWorkspaceId || "";
  const results = useQueries({
    queries: sections.map((section) => ({
      // Own key: the encyclopedia caches the same list as an infinite query.
      queryKey: ["campaign-creative-options", workspaceId, section] as const,
      queryFn: async () => {
        const items: WorkspaceCreative[] = [];
        let cursor: string | null = null;
        do {
          const page = await workspaceCreativesApi.list(workspaceId, section, cursor);
          items.push(...page.items);
          cursor = page.nextCursor;
        } while (cursor);
        return items;
      },
      enabled: Boolean(workspaceId),
    })),
  });
  return {
    items: results.flatMap((result) => result.data ?? []),
    loading: results.some((result) => result.isLoading),
    failed: results.some((result) => result.isError),
  };
}
