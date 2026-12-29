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
  }
}

/** The next request goes out under this key. */
export function setAdSaleCheckoutAttempt(key: string, workspaceId = currentWorkspaceId()) {
  sessionStorage.setItem(storageKey(workspaceId), key);
}

/** The deal is recorded, but a post of it was not created or planned. */
export class AdSalePostFailure extends Error {
  constructor(message: string, readonly reason: string) {
    super(message);
    this.name = "AdSalePostFailure";
  }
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
