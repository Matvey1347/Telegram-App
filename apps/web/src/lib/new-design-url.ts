/**
 * `/new/<page>` is `<page>` in the new design. The prefix lives only in the address:
 * `proxy.ts` serves the same route behind it, links and the router put it back, and code
 * that looks at the current page reads the address without it (`useAppPathname`).
 */
export const NEW_DESIGN_PREFIX = "/new";
/** Set by `proxy.ts` for the server render of a `/new` page. */
export const NEW_DESIGN_HEADER = "x-nexeloq-new-design";
/** The query of that `/new` address, for pages that only redirect. */
export const NEW_DESIGN_SEARCH_HEADER = "x-nexeloq-new-design-search";

const PREFIXED = /^\/new(?=[/?#]|$)/;
/** Not pages of the internal app: the API, files, the way back to the old design and Groshly. */
const OUTSIDE = /^\/(?:api|_next|old|new)(?=[/?#]|$)|^\/finance\/[^/?#]|^\/[^?#]*\.[a-z0-9]+(?=[?#]|$)/i;

export const isNewDesignPath = (path: string | null | undefined) => PREFIXED.test(path ?? "");

/** The same address without `/new`; anything else comes back as it was. */
export function withoutNewDesign(path: string) {
  if (!isNewDesignPath(path)) return path;
  const rest = path.replace(PREFIXED, "");
  // One leading slash only: `//host` would leave the site.
  return `/${rest.replace(/^[/\\]+/, "")}`;
}

/** Adds `/new` to an address inside the app; other sites, `?query`, `#hash` and files stay as they are. */
export function withNewDesign(href: string) {
  if (!/^\/(?![/\\])/.test(href) || OUTSIDE.test(href)) return href;
  return NEW_DESIGN_PREFIX + href.replace(/^\/(?=[?#]|$)/, "");
}

/** For code outside React: keeps the design the browser is showing now. */
export function keepDesign(href: string) {
  return typeof window !== "undefined" && isNewDesignPath(window.location.pathname) ? withNewDesign(href) : href;
}
