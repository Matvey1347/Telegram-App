import { NextRequest, NextResponse } from "next/server";
import { isAppLocale } from "@telegram-system/shared";
import { APP_LOCALE_COOKIE } from "@/i18n/types";
import { DESIGN_OVERRIDE_COOKIE } from "@/lib/appearance";
import { isNewDesignPath, NEW_DESIGN_HEADER, NEW_DESIGN_SEARCH_HEADER, withNewDesign, withoutNewDesign } from "@/lib/new-design-url";

/** Pages of the app only: the design prefix must not touch the API, assets or `/old`. */
const isPageRequest = (request: NextRequest) =>
  request.method === "GET" && (request.headers.has("rsc") || request.headers.get("sec-fetch-dest") === "document");

const samePlace = (request: NextRequest, path: string) => {
  const url = request.nextUrl.clone();
  url.pathname = path;
  return url;
};

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const newDesign = isNewDesignPath(pathname);
  const page = withoutNewDesign(pathname);

  if (newDesign && page === "/analytics") {
    const target = samePlace(request, "/new");
    target.search = "";
    return NextResponse.redirect(target);
  }

  // A link that forgot the prefix (a server redirect, a plain <a>) stays in the new design.
  // `/old` sets the override cookie: that member asked to leave.
  if (!newDesign && isPageRequest(request) && cameFromNewDesign(request) && !request.cookies.has(DESIGN_OVERRIDE_COOKIE)) {
    const target = withNewDesign(pathname);
    if (target !== pathname) return NextResponse.redirect(samePlace(request, target));
  }
  // Groshly and other addresses that have no new design.
  if (newDesign && withNewDesign(page) === page) return NextResponse.redirect(samePlace(request, page));

  const headers = new Headers(request.headers);
  headers.delete(NEW_DESIGN_HEADER);
  headers.delete(NEW_DESIGN_SEARCH_HEADER);
  if (newDesign) {
    headers.set(NEW_DESIGN_HEADER, "1");
    headers.set(NEW_DESIGN_SEARCH_HEADER, request.nextUrl.search);
  }

  const hint = page === "/reset-password" ? request.nextUrl.searchParams.get("locale") : null;
  const locale = isAppLocale(hint) ? hint : null;
  if (locale) {
    const cookies = request.cookies.getAll().filter(({ name }) => name !== APP_LOCALE_COOKIE);
    headers.set("cookie", [...cookies.map(({ name, value }) => `${name}=${value}`), `${APP_LOCALE_COOKIE}=${locale}`].join("; "));
  }

  const response = newDesign
    ? NextResponse.rewrite(samePlace(request, page), { request: { headers } })
    : NextResponse.next({ request: { headers } });
  if (locale) response.cookies.set(APP_LOCALE_COOKIE, locale, { path: "/", maxAge: 31_536_000, sameSite: "lax" });
  // The address decides from here on; what `/old` opened earlier is over.
  if (newDesign && request.cookies.has(DESIGN_OVERRIDE_COOKIE)) response.cookies.delete(DESIGN_OVERRIDE_COOKIE);
  return response;
}

function cameFromNewDesign(request: NextRequest) {
  try {
    return isNewDesignPath(new URL(request.headers.get("referer") ?? "").pathname);
  } catch {
    return false;
  }
}

export const config = {
  matcher: [
    "/reset-password",
    "/new",
    "/new/:path*",
    // Requests from a `/new` page only, so the old design never pays for this. No API, assets or `/old`.
    {
      source: "/((?!api/|_next/|old(?:/|$)|.*\\.).*)",
      has: [{ type: "header", key: "referer", value: "https?://[^/]+/new(?:[/?].*)?" }],
    },
  ],
};
