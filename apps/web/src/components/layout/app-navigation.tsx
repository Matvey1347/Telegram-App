"use client";

import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import {
  CalendarClock,
  CalendarDays,
  ChartNoAxesCombined,
  Trash2,
  Settings,
} from "lucide-react";
import { workspaceFeatureIcons } from "@/lib/features/workspace/workspace-feature-icons";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useRememberedTab } from "@/hooks/use-remembered-tab";
import {
  CRM_REMEMBERED_TABS,
  CRM_REMEMBERED_TAB_SCOPE,
  crmTabPath,
} from "@/lib/features/growth/crm-remembered-tab";
import navigationEn from "@/i18n/locales/en/navigation";
import type { TranslationKey } from "@/i18n/catalog";

type NavigationItem = {
  label: TranslationKey;
  href: string;
  icon: LucideIcon;
  adminOnly?: boolean;
  featureId?: string;
  featureIds?: readonly string[];
  permissionIds?: readonly string[];
};

type NavigationGroup = {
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
      { label: "navigation.aiUsage", href: "/settings/ai-usage", icon: ChartNoAxesCombined, permissionIds: ["operations.viewAiUsage", "operations.manageAi"] },
      { label: "navigation.scheduledTasks", href: "/scheduled-tasks", icon: CalendarClock, featureId: "operations" },
      { label: "navigation.trash", href: "/trash", icon: Trash2, featureId: "operations", permissionIds: ["operations.restoreTrash"] },
    ],
  },
  {
    label: "navigation.workspaceSettings",
    children: [{ label: "navigation.workspaceSettings", href: "/settings", icon: Settings }],
  },
];

function routeIsActive(pathname: string, href: string) {
  if (href === "/" || href === "/settings") return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}

function ItemLink({
  item,
  pathname,
  workspaceId,
  restoreCrmTab,
}: {
  item: NavigationItem;
  pathname: string;
  workspaceId?: string | null;
  restoreCrmTab?: boolean;
}) {
  const [crmTab] = useRememberedTab({
    scope: CRM_REMEMBERED_TAB_SCOPE,
    workspaceId,
    allowedValues: CRM_REMEMBERED_TABS,
    defaultValue: "contacts",
  });
  const href = restoreCrmTab ? crmTabPath(crmTab) : item.href;
  const i18n = useOptionalI18n();
  const t = (key: TranslationKey) =>
    i18n?.t(key) ?? navigationEn[key as keyof typeof navigationEn] ?? key;
  const active = routeIsActive(pathname, item.href);
  const Icon = item.icon;
  return (
    <Link
      href={href}
      title={t(item.label)}
      data-sidebar-item
      aria-current={active ? "page" : undefined}
      className={`flex min-h-10 items-center gap-2.5 cursor-pointer rounded-lg border border-transparent px-3 py-2 text-sm transition ${
        active
          ? "!border-blue-400/45 bg-blue-500/15 text-blue-100"
          : "text-neutral-300 hover:bg-neutral-900 hover:text-white"
      }`}
    >
      <Icon size={17} className="shrink-0" aria-hidden="true" />
      <span data-sidebar-label className="truncate">{t(item.label)}</span>
    </Link>
  );
}

type NavigationAccess = {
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
  const owner = items
    .filter((item) => item.href !== "/" && routeIsActive(path, item.href))
    .sort((a, b) => b.href.length - a.href.length)[0];
  // Sections without a sidebar entry (e.g. channel networks) follow the Telegram resources feature.
  const fallback = owner ?? items.find((item) => item.href === "/telegram-channels");
  return Boolean(fallback && itemAllowed(fallback, access));
}

export function AppNavigation({
  pathname,
  canViewAdmin,
  effectiveFeatureIds,
  effectivePermissionKeys,
  workspaceId,
}: {
  pathname: string;
  workspaceId?: string | null;
  canViewAdmin: boolean;
  effectiveFeatureIds?: readonly string[];
  effectivePermissionKeys?: readonly string[];
}) {
  const i18n = useOptionalI18n();
  const t = (key: TranslationKey) =>
    i18n?.t(key) ?? navigationEn[key as keyof typeof navigationEn] ?? key;
  const featureAllowed = (item: NavigationItem) =>
    !effectiveFeatureIds ||
    ((!item.featureId || effectiveFeatureIds.includes(item.featureId)) &&
      (!item.featureIds ||
        item.featureIds.some((featureId) =>
          effectiveFeatureIds.includes(featureId),
        )));
  const permissionAllowed = (item: NavigationItem) =>
    !item.permissionIds || (effectivePermissionKeys
      ? item.permissionIds.some((id) => effectivePermissionKeys.includes(id))
      : canViewAdmin);
  const visiblePrimaryItems = primaryItems.filter(featureAllowed);
  const visibleGroups = groups
    .map((group) => ({
      ...group,
      children: group.children
        .filter(
          (item) =>
            featureAllowed(item) &&
            permissionAllowed(item) &&
            (!item.adminOnly || canViewAdmin),
        )
        .map((item) =>
          item.href === "/ad-sales" &&
          effectiveFeatureIds &&
          !effectiveFeatureIds.some(
            (id) => id === "adSales.crm" || id === "adSales.sales",
          ) &&
          effectiveFeatureIds.includes("adSales.leads")
            ? { ...item, href: "/ad-sales/leads" }
            : item,
        ),
    }))
    .filter((group) => group.children.length > 0);
  return (
    <nav aria-label={t("navigation.primary")} className="app-scrollbar min-h-0 flex-1 space-y-1 overflow-y-auto pr-1">
      {visiblePrimaryItems.map((item) => <ItemLink key={item.href} item={item} pathname={pathname} />)}
      {visibleGroups.map((group) => (
        <section key={group.label} aria-label={t(group.label)} className="mt-2 space-y-1 border-t border-neutral-800 pt-2">
          {group.label !== "navigation.workspaceSettings" && (
            <h2 data-sidebar-expanded-only className="px-3 py-1 text-xs font-medium uppercase tracking-wide text-neutral-400">
              {t(group.label)}
            </h2>
          )}
          {group.children.map((item) => <ItemLink key={item.href} item={item} pathname={pathname} workspaceId={workspaceId} restoreCrmTab={item.href === "/ad-sales"} />)}
        </section>
      ))}
    </nav>
  );
}
