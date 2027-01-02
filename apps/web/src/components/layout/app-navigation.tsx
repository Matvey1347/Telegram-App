"use client";

import Link from "@/components/navigation/link";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useRememberedTab } from "@/hooks/use-remembered-tab";
import {
  CRM_REMEMBERED_TABS,
  CRM_REMEMBERED_TAB_SCOPE,
  crmTabPath,
} from "@/lib/features/growth/crm-remembered-tab";
import navigationEn from "@/i18n/locales/en/navigation";
import type { TranslationKey } from "@/i18n/catalog";
import { routeIsActive, visibleNavigation, type NavigationItem } from "./navigation-model";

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
  const active = routeIsActive(pathname, item.href) || (item.href === "/ad-campaigns" && routeIsActive(pathname, "/promos"));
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
  const { primary, groups } = visibleNavigation({ canViewAdmin, effectiveFeatureIds, effectivePermissionKeys });
  return (
    <nav aria-label={t("navigation.primary")} className="app-scrollbar min-h-0 flex-1 space-y-1 overflow-y-auto pr-1">
      {primary.map((item) => <ItemLink key={item.href} item={item} pathname={pathname} />)}
      {groups.map((group) => (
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
