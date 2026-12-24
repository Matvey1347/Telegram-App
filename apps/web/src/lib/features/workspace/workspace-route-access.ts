import { isNewDesignPath, withNewDesign, withoutNewDesign } from "@/lib/new-design-url";

type WorkspaceAccessSnapshot = {
  featureIds: readonly string[];
};

const featureLandingPaths: readonly [featureId: string, path: string][] = [
  ["dashboard", "/"],
  ["channels", "/telegram-channels"],
  ["posts", "/telegram-posts"],
  ["bots", "/telegram-bots"],
  ["adSales.crm", "/ad-sales/clients"],
  ["adSales.sales", "/ad-sales/sales"],
  ["adSales.leads", "/ad-sales/leads"],
  ["advertising", "/ad-campaigns"],
  ["finance", "/finance"],
  ["operations", "/scheduled-tasks"],
  ["workspace", "/settings"],
  ["members", "/workspace-members"],
];

const featureRoutePrefixes: readonly [
  prefix: string,
  featureIds: readonly string[],
][] = [
  ["/telegram-posts", ["posts"]],
  ["/telegram-channels", ["channels"]],
  ["/telegram-channel-networks", ["channels"]],
  ["/telegram/channels", ["channels"]],
  ["/telegram-bots", ["bots"]],
  ["/system-bot", ["systemBots"]],
  ["/ad-sales/leads", ["adSales.leads"]],
  ["/ad-sales", ["adSales.crm", "adSales.sales"]],
  ["/ad-campaigns", ["advertising"]],
  ["/promos", ["advertising"]],
  ["/advertising-channels", ["advertising"]],
  ["/ad-sources", ["advertising"]],
  ["/finance", ["finance"]],
  ["/currencies", ["finance"]],
  ["/accounts", ["finance"]],
  ["/transactions", ["finance"]],
  ["/transfers", ["finance"]],
  ["/categories", ["finance"]],
  ["/scheduled-tasks", ["operations"]],
  ["/trash", ["operations"]],
  ["/settings", ["workspace", "operations", "members"]],
  ["/workspace-members", ["members"]],
  ["/roles", ["members"]],
];

function matchesRoute(pathname: string, prefix: string) {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function workspaceLandingPath(access?: WorkspaceAccessSnapshot) {
  if (!access) return "/";
  return (
    featureLandingPaths.find(([featureId]) =>
      access.featureIds.includes(featureId),
    )?.[1] ?? "/account"
  );
}

export function workspacePathIsAllowed(
  pathname: string,
  access?: WorkspaceAccessSnapshot,
) {
  if (!access) return true;
  if (pathname === "/") return access.featureIds.includes("dashboard");
  if (pathname === "/ad-sales" && access.featureIds.includes("adSales.leads")) return true;

  const route = featureRoutePrefixes.find(([prefix]) =>
    matchesRoute(pathname, prefix),
  );
  return (
    !route ||
    route[1].some((featureId) => access.featureIds.includes(featureId))
  );
}

/** Where the member may go; the access rules know plain addresses, a `/new` request gets a `/new` answer. */
export function resolveWorkspacePath(
  requested: string,
  access?: WorkspaceAccessSnapshot,
  activeWorkspaceId?: string,
) {
  const requestedPath = withoutNewDesign(requested);
  const destination = notificationWorkspaceDestination(requestedPath);
  if (destination && activeWorkspaceId && destination !== activeWorkspaceId)
    return requested;
  const pathname = requestedPath.split(/[?#]/, 1)[0] || "/";
  if (workspacePathIsAllowed(pathname, access)) return requested;
  const landing = workspaceLandingPath(access);
  return isNewDesignPath(requested) ? withNewDesign(landing) : landing;
}

/** Membership is validated by NotificationNavigationCoordinator before mounting a target. */
export function notificationWorkspaceDestination(path: string) {
  if (!path.startsWith("/") || path.startsWith("//")) return null;
  return (
    new URLSearchParams(path.split("?")[1]?.split("#")[0] ?? "")
      .get("workspaceId")
      ?.trim() || null
  );
}
