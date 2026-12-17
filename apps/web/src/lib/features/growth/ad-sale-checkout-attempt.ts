function storageKey() {
  const workspaceId = localStorage.getItem("selected-workspace-id") || "default";
  return `telegram-ad-sale:checkout-attempt:${workspaceId}`;
}

export function getAdSaleCheckoutAttempt() {
  const key = storageKey();
  const existing = sessionStorage.getItem(key);
  if (existing) return existing;
  const created = crypto.randomUUID();
  sessionStorage.setItem(key, created);
  return created;
}

export function clearAdSaleCheckoutAttempt(attempt: string) {
  const key = storageKey();
  if (sessionStorage.getItem(key) === attempt) sessionStorage.removeItem(key);
}
