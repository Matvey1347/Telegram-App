export type CrmInboxView = {
  status: string;
  tagId: string;
  unread: boolean;
  archived: boolean;
  search: string;
};

export const defaultCrmInboxView: CrmInboxView = {
  status: "UNCLASSIFIED",
  tagId: "",
  unread: false,
  archived: false,
  search: "",
};

const routeKeys = ["status", "clientStatus", "tagId", "unread", "archived", "search"] as const;

export function resolveCrmInboxView(
  stored: unknown,
  route: URLSearchParams,
  allowedStatuses: readonly string[],
  defaultStatus = defaultCrmInboxView.status,
): CrmInboxView {
  const fallback = { ...defaultCrmInboxView, status: defaultStatus };
  const saved = isCrmInboxView(stored) ? stored : fallback;
  const hasExplicitFilter = routeKeys.some((key) => route.has(key));
  const source = hasExplicitFilter ? fallback : saved;
  const requestedStatus = route.get("status") ?? route.get("clientStatus");
  const status = requestedStatus ?? source.status;
  return {
    status: allowedStatuses.includes(status) ? status : defaultStatus,
    tagId: route.has("tagId") ? route.get("tagId") ?? "" : source.tagId,
    unread: route.has("unread") ? route.get("unread") === "true" : source.unread,
    archived: route.has("archived") ? route.get("archived") === "true" : source.archived,
    search: route.has("search") ? route.get("search") ?? "" : source.search,
  };
}

export function isCrmInboxView(value: unknown): value is CrmInboxView {
  if (!value || typeof value !== "object") return false;
  const view = value as Partial<CrmInboxView>;
  return typeof view.status === "string" && typeof view.tagId === "string" &&
    typeof view.unread === "boolean" && typeof view.archived === "boolean" &&
    typeof view.search === "string";
}
