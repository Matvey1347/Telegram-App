/** Browser-only command identity persistence; no payload or credentials. */
function readPair(key: string, legacyKey = key) {
  const current = window.localStorage.getItem(key);
  const legacy = window.sessionStorage.getItem(legacyKey);
  if (current !== null && legacy !== null && current !== legacy)
    throw new Error("Conflicting pending operation identities. Verify the history before retrying.");
  return current ?? legacy;
}

export function readDurableCommandPointer(key: string, legacyKey = key) {
  return readPair(key, legacyKey);
}

/** Compare against the exact pointer; this is not a distributed or cross-tab lock. */
export function persistDurableCommandPointer(
  key: string,
  value: string,
  legacyKey = key,
) {
  const existing = readPair(key, legacyKey);
  if (existing !== null && existing !== value)
    throw new Error("A different operation still awaits verification.");
  window.localStorage.setItem(key, value);
  if (window.localStorage.getItem(key) !== value)
    throw new Error("Could not persist operation identity.");
  // Remove the same-tab legacy pointer only after the durable write is verified.
  if (window.sessionStorage.getItem(legacyKey) === value)
    window.sessionStorage.removeItem(legacyKey);
}

export function clearDurableCommandPointer(
  key: string,
  value: string,
  legacyKey = key,
) {
  if (window.localStorage.getItem(key) === value)
    window.localStorage.removeItem(key);
  if (window.sessionStorage.getItem(legacyKey) === value)
    window.sessionStorage.removeItem(legacyKey);
}

/** The logical command key can contain a normalized input; never store that key durably. */
export async function fingerprintCommandKey(logicalKey: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(logicalKey));
  return `durable-operation-command:v1:${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}


// Scoped command records may include a bounded, explicitly retryable business
// payload. Never put credentials or unrestricted form drafts in these records.
export function readDurableCommandSnapshot(key: string): string | null | undefined {
  try { return readPair(key); } catch { return undefined; }
}

/** Compare a serialized command before replacing or clearing it. The server
 * remains authoritative when browser tabs access storage concurrently. */
export function compareAndStoreDurableCommandSnapshot(
  key: string,
  expected: string | null,
  next: string | null,
) {
  if (readDurableCommandSnapshot(key) !== expected)
    throw new Error("Pending command identity changed.");
  if (next !== null) {
    window.localStorage.setItem(key, next);
    if (window.localStorage.getItem(key) !== next)
      throw new Error("Could not persist the pending command.");
  } else if (window.localStorage.getItem(key) === expected) {
    window.localStorage.removeItem(key);
  }
  if (window.sessionStorage.getItem(key) === expected)
    window.sessionStorage.removeItem(key);
  if (readDurableCommandSnapshot(key) !== next)
    throw new Error("Could not verify pending command storage.");
}
