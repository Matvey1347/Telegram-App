/**
 * Device-local "last opened page" memory (R270). Reuses the R261 cookie layer
 * (scope "lastpage", per workspace). Only allow-listed internal pathnames are
 * stored: no query, no auth/login/error screens, no modals.
 * Priority on app launch: explicit deep link > remembered page > default.
 */
export const LAST_PAGE_SCOPE = "lastpage";

/** Dashboard and the static navigation sections that may be restored. */
const STATIC_SECTIONS = [
  "/finance",
  "/telegram-channels",
  "/publication-calendar",
  "/telegram-posts",
  "/telegram-bots",
  "/telegram-channel-networks",
  "/ad-sales",
  "/ad-campaigns",
  "/promos",
  "/settings",
  "/scheduled-tasks",
  "/trash",
] as const;

/**
 * Detail pages carry an entity id (it can be deleted, foreign or forbidden), so
 * they restore to their static parent section instead of the id URL.
 */
const DETAIL_PARENTS: readonly (readonly [RegExp, string])[] = [
  [/^\/telegram\/channels\/[^/]+/, "/telegram-channels"],
  [/^\/telegram-posts\/[^/]+(\/|$)/, "/telegram-posts"],
  [/^\/telegram-channel-networks\/[^/]+/, "/telegram-channel-networks"],
  [/^\/telegram-bots\/(?!global-config)[^/]+\//, "/telegram-bots"],
  [/^\/ad-campaigns\/(?!mutual-promotion)[^/]+/, "/ad-campaigns"],
  [/^\/ad-sales\/(clients|contacts|campaigns)\//, "/ad-sales"],
];

const MAX_PATH_LENGTH = 300;

function isSafeInternalPath(pathname: string | null | undefined): pathname is string {
  if (!pathname || pathname.length > MAX_PATH_LENGTH) return false;
  if (!pathname.startsWith("/") || pathname.startsWith("//") || pathname.includes("\\")) return false;
  return !(pathname.includes("..") || /[\s?#]/.test(pathname));
}

/** Static restorable path for the visited page, or null for service/unknown pages (not stored). */
export function toRestorablePath(pathname: string | null | undefined): string | null {
  if (!isSafeInternalPath(pathname)) return null;
  if (pathname === "/") return "/";
  for (const [pattern, parent] of DETAIL_PARENTS) if (pattern.test(pathname)) return parent;
  const isStatic = STATIC_SECTIONS.some((root) => pathname === root || pathname.startsWith(`${root}/`));
  return isStatic ? pathname : null;
}

/** A stored value is valid for restore only if it is already a static restorable path. */
export function isRememberablePath(pathname: string | null | undefined): pathname is string {
  return pathname != null && toRestorablePath(pathname) === pathname;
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
  /** Route and workspace-access check (navigation permissions); defaults to allowing. */
  canOpen?: (path: string) => boolean;
}): string | null {
  if (!isPlainAppLaunch(input.pathname, input.search, input.hash)) return null;
  if (!isRememberablePath(input.saved) || input.saved === "/") return null;
  return input.canOpen && !input.canOpen(input.saved) ? null : input.saved;
}

/**
 * Inline <head> script: hides the page (no default-dashboard frame) only when a
 * plain launch of "/" or "/new" has a remembered page for the stored workspace. The hook
 * reveals it right after redirect/decision; a timer reveals it regardless.
 */
export const LAUNCH_PENDING_ATTRIBUTE = "data-nexeloq-launch-pending";
export function launchGuardScript(maxWaitMs = 2500) {
  return `try{var l=location;if((l.pathname==="/"||l.pathname==="/new")&&!/[?&](?!source=|app=)[^=&]+/.test(l.search.replace(/^\\?/,"&"))&&!/tgWebApp|startapp/i.test(l.hash)){var w=localStorage.getItem("selected-workspace-id");if(w){var n="rtab_${LAST_PAGE_SCOPE}_"+encodeURIComponent(w)+"=",c=document.cookie.split("; ").find(function(x){return x.indexOf(n)===0});if(c&&decodeURIComponent(c.slice(n.length))!=="/"){var d=document.documentElement;d.setAttribute("${LAUNCH_PENDING_ATTRIBUTE}","");setTimeout(function(){d.removeAttribute("${LAUNCH_PENDING_ATTRIBUTE}")},${maxWaitMs})}}}}catch(e){}`;
}
