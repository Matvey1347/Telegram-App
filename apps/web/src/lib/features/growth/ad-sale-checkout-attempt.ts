function currentWorkspaceId() {
  return localStorage.getItem("selected-workspace-id") || "default";
}

export const getAdSaleCheckoutWorkspace = currentWorkspaceId;

function storageKey(workspaceId = currentWorkspaceId()) {
  return `telegram-ad-sale:checkout-attempt:${workspaceId}`;
}

export function getAdSaleCheckoutAttemptContext(workspaceId = currentWorkspaceId()) {
  return { workspaceId, key: getAdSaleCheckoutAttempt(workspaceId) };
}

export function getAdSaleCheckoutAttempt(workspaceId = currentWorkspaceId()) {
  const scope = storageKey(workspaceId);
  const existing = sessionStorage.getItem(scope);
  if (existing) return existing;
  const key = crypto.randomUUID();
  sessionStorage.setItem(scope, key);
  return key;
}

export function isAdSaleCheckoutWorkspace(workspaceId: string) {
  return currentWorkspaceId() === workspaceId;
}

export function clearAdSaleCheckoutAttempt(attempt: string, workspaceId = currentWorkspaceId()) {
  const scope = storageKey(workspaceId);
  if (sessionStorage.getItem(scope) === attempt) {
    sessionStorage.removeItem(scope);
    sessionStorage.removeItem(`${scope}:uncertain`);
    sessionStorage.removeItem(`${scope}:drafts`);
  }
}

/** The drafts the attempt was sent from, so a recorded deal does not stay behind as an unfinished one. */
export function rememberAdSaleCheckoutDrafts(draftIds: string[], workspaceId = currentWorkspaceId()) {
  sessionStorage.setItem(`${storageKey(workspaceId)}:drafts`, JSON.stringify(draftIds));
}

export function getAdSaleCheckoutDrafts(workspaceId = currentWorkspaceId()): string[] {
  return JSON.parse(sessionStorage.getItem(`${storageKey(workspaceId)}:drafts`) ?? "[]") as string[];
}

export function markAdSaleCheckoutUncertain(workspaceId = currentWorkspaceId()) {
  const attempt = getAdSaleCheckoutAttemptContext(workspaceId);
  sessionStorage.setItem(`${storageKey(attempt.workspaceId)}:uncertain`, attempt.key);
  return attempt;
}

export function isAdSaleCheckoutUncertain(workspaceId?: string) {
  if (typeof window === "undefined") return false;
  try {
    return sessionStorage.getItem(`${storageKey(workspaceId)}:uncertain`) !== null;
  } catch {
    return true;
  }
}

export function clearAdSaleCheckoutUncertainty(attempt: { workspaceId: string; key: string }) {
  const scope = storageKey(attempt.workspaceId);
  if (sessionStorage.getItem(`${scope}:uncertain`) === attempt.key) {
    sessionStorage.removeItem(`${scope}:uncertain`);
  }
}

export function startDifferentAdSaleAttempt() {
  const scope = storageKey();
  const previous = sessionStorage.getItem(scope);
  if (previous) sessionStorage.setItem(`${scope}:unresolved:${previous}`, "true");
  sessionStorage.removeItem(scope);
  sessionStorage.removeItem(`${scope}:uncertain`);
}
