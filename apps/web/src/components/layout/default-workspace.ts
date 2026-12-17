import type { WorkspaceInfo } from "../../lib/api-types";

/**
 * Fallback when no valid `selected-workspace-id` is stored (cleared WebView
 * storage). The list is ordered by membership age, so `[0]` can be a test
 * workspace. Prefer owned workspaces, then the one with most members; ties
 * keep list order.
 */
export function pickDefaultWorkspaceId(
  workspaces: readonly Pick<WorkspaceInfo, "id" | "role" | "memberCount">[],
): string {
  let best = workspaces[0];
  const score = (w: (typeof workspaces)[number]) =>
    [w.role === "owner" ? 1 : 0, w.memberCount ?? 0] as const;
  for (const w of workspaces) {
    const [ro, mo] = score(w);
    const [rb, mb] = score(best);
    if (ro > rb || (ro === rb && mo > mb)) best = w;
  }
  return best.id;
}
