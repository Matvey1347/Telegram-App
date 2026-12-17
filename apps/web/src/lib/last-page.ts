/**
 * Device-local "last opened page" memory (R270). Reuses the R261 cookie layer
 * (scope "lastpage", per workspace). Only allow-listed internal pathnames are
 * stored: no query, no auth/login/error screens, no modals.
 * Priority on app launch: explicit deep link > remembered page > default.
 */
export const LAST_PAGE_SCOPE = "lastpage";

/** Top-level sections of the internal app that may be restored. */
const REMEMBERABLE_ROOTS = [
  "finance",
  "telegram-channels",
  "publication-calendar",
  "telegram-posts",
  "telegram-bots",
  "telegram-channel-networks",
  "telegram-user-accounts",
  "ai-posting",
  "ad-sales",
  "ad-campaigns",
  "ad-sources",
  "promos",
  "advertising-channels",
  "settings",
  "scheduled-tasks",
  "trash",
  "transactions",
  "accounts",
  "transfers",
  "categories",
  "currencies",
  "workspace-members",
  "roles",
  "account",
] as const;

const MAX_PATH_LENGTH = 300;

export function isRememberablePath(pathname: string | null | undefined): pathname is string {
  if (!pathname || pathname.length > MAX_PATH_LENGTH) return false;
  if (!pathname.startsWith("/") || pathname.startsWith("//") || pathname.includes("\\")) return false;
  if (pathname.includes("..") || /[\s?#]/.test(pathname)) return false;
  const root = pathname.split("/")[1];
  return (REMEMBERABLE_ROOTS as readonly string[]).includes(root);
}

/** Query keys the PWA start_url and install flow add; they are not a deep link. */
const LAUNCH_NEUTRAL_PARAMS = new Set(["source", "app"]);

/** True for a plain app launch: root URL with no deep-link, Mini App or auth parameters. */
export function isPlainAppLaunch(pathname: string, search: string, hash = ""): boolean {
  if (pathname !== "/") return false;
  if (/tgWebApp|startapp/i.test(hash)) return false;
  for (const key of new URLSearchParams(search).keys()) {
    if (!LAUNCH_NEUTRAL_PARAMS.has(key)) return false;
  }
  return true;
}

/** Returns the pathname to replace the launch URL with, or null to stay on the default page. */
export function resolveLaunchRedirect(input: {
  pathname: string;
  search: string;
  hash?: string;
  saved: string | null;
}): string | null {
  if (!isPlainAppLaunch(input.pathname, input.search, input.hash)) return null;
  return isRememberablePath(input.saved) ? input.saved : null;
}
