import type { TranslationKey } from "@/i18n/catalog";
import type { NavigationAccess } from "../navigation-model";

export type SubPage = {
  id: string;
  label: TranslationKey;
  href: string;
  /** Any one of these permissions opens the page; none means the section's own rule is enough. */
  permissionIds?: readonly string[];
};

/** Pages inside a menu section, keyed by the section route. Addresses are the ones the pages already use. */
const SUB_PAGES: Record<string, readonly SubPage[]> = {
  "/": [
    { id: "today", label: "navigation.sub.today", href: "/" },
    { id: "analytics", label: "navigation.sub.analytics", href: "/analytics" },
  ],
  "/telegram-posts": [
    { id: "ai-posting", label: "navigation.aiPosting", href: "/telegram-posts?postView=ai-posting" },
    { id: "calendar", label: "navigation.sub.postCalendar", href: "/telegram-posts?postView=calendar" },
    { id: "editor", label: "navigation.sub.postEditor", href: "/telegram-posts?postView=editor" },
  ],
  "/ad-sales": [
    { id: "inbox", label: "navigation.sub.inbox", href: "/ad-sales/inbox", permissionIds: ["adSales.crm.viewOwn", "adSales.crm.viewAny"] },
    { id: "contacts", label: "navigation.sub.clients", href: "/ad-sales" },
    { id: "sales", label: "navigation.sub.deals", href: "/ad-sales/sales", permissionIds: ["adSales.sales.view"] },
  ],
  "/ad-campaigns": [
    { id: "campaigns", label: "navigation.sub.campaigns", href: "/ad-campaigns?section=campaigns" },
    { id: "hypotheses", label: "navigation.sub.hypotheses", href: "/ad-campaigns?section=hypotheses" },
    { id: "promo", label: "navigation.sub.promo", href: "/ad-campaigns?section=promo" },
    { id: "mutual-promotion", label: "navigation.sub.mutual", href: "/ad-campaigns?section=mutual-promotion" },
  ],
  "/ai": [
    { id: "usage", label: "navigation.sub.aiUsage", href: "/ai/usage" },
    { id: "agents", label: "navigation.sub.aiAgents", href: "/ai/agents" },
    { id: "settings", label: "navigation.sub.aiSettings", href: "/ai/settings" },
  ],
};

/**
 * Sections whose own tabs already give every page: one menu item, no list under it.
 * The three tabs of the resources page share the access rule of the section, so its first tab opens for everyone who sees the item.
 */
export const SECTION_ENTRY: Readonly<Record<string, string>> = { "/telegram-channels": "/telegram-channels?tab=channels" };

export const ADS_SECTION_IDS = ["campaigns", "hypotheses", "promo", "mutual-promotion", "own-promotion"] as const;

export function subPagesFor(section: string, { effectivePermissionKeys }: NavigationAccess): readonly SubPage[] {
  return (SUB_PAGES[section] ?? []).filter(
    ({ permissionIds }) =>
      !permissionIds || !effectivePermissionKeys || permissionIds.some((id) => effectivePermissionKeys.includes(id)),
  );
}

/** Which sub-page of `section` is on screen. `rememberedAds` is the ads tab opened last on this device. */
export function activeSubPage(
  section: string,
  pathname: string,
  params: Pick<URLSearchParams, "get">,
  rememberedAds: string,
): string | null {
  if (section === "/") return pathname === "/analytics" ? "analytics" : "today";
  if (section === "/ad-campaigns") {
    const ads = ADS_SECTION_IDS.find((id) => id === params.get("section")) ?? rememberedAds;
    return ads === "own-promotion" ? "mutual-promotion" : ads;
  }
  if (section === "/telegram-posts") return pathname.match(/^\/telegram-posts\/[^/]+\/([^/]+)/)?.[1] ?? params.get("postView");
  if (section === "/ai") return pathname.split("/")[2] ?? "usage";
  if (section !== "/ad-sales") return null;
  const page = pathname.split("/")[2];
  if (!page || page === "contacts" || page === "clients" || page === "leads") return "contacts";
  return page === "campaigns" ? "sales" : page;
}
