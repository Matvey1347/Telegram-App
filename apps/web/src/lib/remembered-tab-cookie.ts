/**
 * Device-local "last opened tab" memory (R261). Stored in a first-party cookie,
 * not the DB or localStorage: each browser/device remembers its own tab.
 * Only an allow-listed tab id is stored, never user data.
 */
const COOKIE_PREFIX = "rtab";
const ONE_YEAR_SECONDS = 31_536_000;
export const REMEMBERED_TAB_EVENT = "telegram-system:remembered-tab";

export function rememberedTabCookieName(scope: string, workspaceId: string) {
  return `${COOKIE_PREFIX}_${encodeURIComponent(scope)}_${encodeURIComponent(workspaceId)}`;
}

export function readRememberedTab(scope: string, workspaceId: string): string | null {
  if (typeof document === "undefined") return null;
  const name = `${rememberedTabCookieName(scope, workspaceId)}=`;
  for (const part of document.cookie.split("; ")) {
    if (!part.startsWith(name)) continue;
    try {
      return decodeURIComponent(part.slice(name.length));
    } catch {
      return null; // malformed cookie is ignored like an unknown tab
    }
  }
  return null;
}

export function writeRememberedTab(scope: string, workspaceId: string, value: string) {
  if (typeof document === "undefined") return;
  if (readRememberedTab(scope, workspaceId) === value) return;
  document.cookie = `${rememberedTabCookieName(scope, workspaceId)}=${encodeURIComponent(value)}; Path=/; Max-Age=${ONE_YEAR_SECONDS}; SameSite=Lax`;
  window.dispatchEvent(new Event(REMEMBERED_TAB_EVENT));
}
