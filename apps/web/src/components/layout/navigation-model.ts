import type { LucideIcon } from "lucide-react";
import {
  CalendarClock,
  CalendarDays,
  ChartNoAxesCombined,
  Trash2,
  Settings,
} from "lucide-react";
import { workspaceFeatureIcons } from "@/lib/features/workspace/workspace-feature-icons";
import type { TranslationKey } from "@/i18n/catalog";

/** Sections, routes and access rules of the app menu; both designs draw from it. */
export type NavigationItem = {
  label: TranslationKey;
  href: string;
  icon: LucideIcon;
  adminOnly?: boolean;
  featureId?: string;
  featureIds?: readonly string[];
  permissionIds?: readonly string[];
};

export type NavigationGroup = {
  label: TranslationKey;
  children: readonly NavigationItem[];
};

const primaryItems: readonly NavigationItem[] = [
  {
    label: "navigation.overview",
    href: "/",
    icon: workspaceFeatureIcons.dashboard,
    featureId: "dashboard",
  },
  {
    label: "navigation.finance",
    href: "/finance",
    icon: workspaceFeatureIcons.finance,
    featureId: "finance",
  },
];

const groups: readonly NavigationGroup[] = [
  {
    label: "navigation.telegram",
    children: [
      {
        label: "navigation.resources",
        href: "/telegram-channels",
        icon: workspaceFeatureIcons.channels,
        featureId: "channels",
      },
      {
        label: "navigation.publicationCalendar",
        href: "/publication-calendar",
        icon: CalendarDays,
        featureId: "posts",
      },
      {
        label: "navigation.posts",
        href: "/telegram-posts",
        icon: workspaceFeatureIcons.posts,
        featureId: "posts",
      },
      {
        label: "navigation.bots",
        href: "/telegram-bots",
        icon: workspaceFeatureIcons.bots,
        featureId: "bots",
      },
    ],
  },
  {
    label: "navigation.growth",
    children: [
      {
        label: "navigation.crm",
        href: "/ad-sales",
        icon: workspaceFeatureIcons["adSales.sales"],
        featureIds: ["adSales.crm", "adSales.sales", "adSales.leads"],
      },
      {
        label: "navigation.ads",
        href: "/ad-campaigns",
        icon: workspaceFeatureIcons.advertising,
        featureId: "advertising",
      },
    ],
  },
  {
    label: "navigation.operations",
    children: [
      { label: "navigation.ai", href: "/ai", icon: ChartNoAxesCombined, permissionIds: ["operations.viewAiUsage", "operations.manageAi"] },
      { label: "navigation.scheduledTasks", href: "/scheduled-tasks", icon: CalendarClock, featureId: "operations" },
      { label: "navigation.trash", href: "/trash", icon: Trash2, featureId: "operations", permissionIds: ["operations.restoreTrash"] },
    ],
  },
  {
    label: "navigation.workspaceSettings",
    children: [{ label: "navigation.workspaceSettings", href: "/settings", icon: Settings }],
  },
];

export function routeIsActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/" || pathname === "/analytics";
  if (href === "/settings") return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}

export type NavigationAccess = {
  canViewAdmin: boolean;
  effectiveFeatureIds?: readonly string[];
  effectivePermissionKeys?: readonly string[];
};

function itemAllowed(item: NavigationItem, access: NavigationAccess) {
  const { effectiveFeatureIds, effectivePermissionKeys, canViewAdmin } = access;
  const featureOk =
    !effectiveFeatureIds ||
    ((!item.featureId || effectiveFeatureIds.includes(item.featureId)) &&
      (!item.featureIds || item.featureIds.some((id) => effectiveFeatureIds.includes(id))));
  const permissionOk =
    !item.permissionIds ||
    (effectivePermissionKeys ? item.permissionIds.some((id) => effectivePermissionKeys.includes(id)) : canViewAdmin);
  return featureOk && permissionOk && (!item.adminOnly || canViewAdmin);
}

/** True when the sidebar section owning `path` is visible for this workspace access (used to validate a restored page). */
export function canOpenNavigationPath(path: string, access: NavigationAccess) {
  const items = [...primaryItems, ...groups.flatMap((group) => group.children)];
  if (routeIsActive(path, "/promos")) {
    const ads = items.find((item) => item.href === "/ad-campaigns");
    return Boolean(ads && itemAllowed(ads, access));
  }
  const owner = items
    .filter((item) => item.href !== "/" && routeIsActive(path, item.href))
    .sort((a, b) => b.href.length - a.href.length)[0];
  // Sections without a sidebar entry (e.g. channel networks) follow the Telegram resources feature.
  const fallback = owner ?? items.find((item) => item.href === "/telegram-channels");
  return Boolean(fallback && itemAllowed(fallback, access));
}

/** Menu sections this member may open. */
export function visibleNavigation(access: NavigationAccess): {
  primary: NavigationItem[];
  groups: NavigationGroup[];
} {
  const features = access.effectiveFeatureIds;
  const leadsOnly =
    features?.includes("adSales.leads") &&
    !features.some((id) => id === "adSales.crm" || id === "adSales.sales");
  return {
    primary: primaryItems.filter((item) => itemAllowed(item, access)),
    groups: groups
      .map((group) => ({
        ...group,
        children: group.children
          .filter((item) => itemAllowed(item, access))
          .map((item) => (item.href === "/ad-sales" && leadsOnly ? { ...item, href: "/ad-sales/leads" } : item)),
      }))
      .filter((group) => group.children.length > 0),
  };
}
