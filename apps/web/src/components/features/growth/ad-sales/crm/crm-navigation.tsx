"use client";

import { useOptionalI18n } from "@/providers/i18n-provider";
import Link from "@/components/navigation/link";
import { InboxBarSpace, SectionTabs, useIsV2, type SectionTab } from "@/components/layout/v2/section-tabs";
import { CrmAiUsage } from "@/components/features/operations/ai/crm-ai-usage";
import { useAppPathname } from "@/hooks/use-app-pathname";
import {
  CircleDollarSign,
  Users,
  Inbox,
  Settings2,
} from "lucide-react";
import { CrmSaleReturnLink } from "./crm-sale-return-link";
import { crmText } from "./crm-copy";
import { useCrmSalesCopy } from "./crm-sales-copy";
import { useQuery } from "@tanstack/react-query";
import { authApi } from "@/lib/api";
import { authKeys } from "@/lib/query-keys";
import { getCrmInboxFacets } from "@/lib/features/growth/crm-inbox-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { crmPermissions } from "./crm-permissions";
import { useLayoutEffect, useRef } from "react";

import { useAuth } from "@/hooks/use-auth";
import { useRememberedTab } from "@/hooks/use-remembered-tab";
import {
  CRM_REMEMBERED_TABS,
  CRM_REMEMBERED_TAB_SCOPE,
  crmTabFromPathname,
} from "@/lib/features/growth/crm-remembered-tab";

import styles from "./crm-navigation.module.css";
import { useUiText } from "@/i18n/ui-text";

const primary = [
  ["nav.contacts", "/ad-sales", Users],
  ["nav.deals", "/ad-sales/sales", CircleDollarSign],
] as const;

export function CrmNavigation({
  canViewInbox,
  canViewSales,
  canViewSettings,
  inboxLayout = false,
  threadOpen = false,
}: {
  canViewInbox?: boolean;
  canViewSales?: boolean;
  canViewSettings?: boolean;
  inboxLayout?: boolean;
  threadOpen?: boolean;
}) {
  const tx = useUiText();
  const i18n = useOptionalI18n();
  const t = useCrmSalesCopy();
  const ru = i18n?.locale === "ru";
  const navRu = {
    "nav.contacts": tx("Clients"),
    "nav.deals": tx("Deals"),
  } as const;
  const pathname = useAppPathname();
  const { workspace: authWorkspace } = useAuth();
  // Every CRM page records its tab; the sidebar CRM link restores it.
  useRememberedTab({
    scope: CRM_REMEMBERED_TAB_SCOPE,
    workspaceId: authWorkspace?.id,
    allowedValues: CRM_REMEMBERED_TABS,
    defaultValue: "contacts",
    explicitValue: crmTabFromPathname(pathname),
  });
  const v2 = useIsV2();
  const tabsRef = useRef<HTMLDivElement>(null);
  const me = useQuery({
    queryKey: authKeys.me(),
    queryFn: authApi.me,
    staleTime: 5 * 60_000,
    enabled: canViewSales === undefined || canViewInbox === undefined,
  });
  const permissions = crmPermissions(me.data?.workspace.access);
  const showSales = canViewSales ?? permissions.canViewSales;
  const contactsActive =
    pathname === "/ad-sales" ||
    pathname.startsWith("/ad-sales/contacts") ||
    pathname.startsWith("/ad-sales/clients");
  const showInbox =
    canViewInbox ?? (permissions.canViewOwn || permissions.canViewAll);
  const facets = useQuery({ queryKey: telegramCrmKeys.inboxFacets(), queryFn: ({ signal }) => getCrmInboxFacets(signal), enabled: showInbox, staleTime: 60_000 });
  useLayoutEffect(() => {
    const container = tabsRef.current;
    const active = container?.querySelector<HTMLElement>(
      '[aria-current="page"]',
    );
    if (!container || !active) return;
    const left = active.offsetLeft;
    if (left < container.scrollLeft) container.scrollLeft = left;
    else if (
      left + active.offsetWidth >
      container.scrollLeft + container.clientWidth
    )
      container.scrollLeft = left + active.offsetWidth - container.clientWidth;
  }, [pathname, showSales, showInbox, canViewSettings]);
  if (v2) {
    const inboxActive = pathname.startsWith("/ad-sales/inbox");
    const settings = i18n?.t("crm.settings.nav") ?? "Settings";
    // The deals page passes no access of its own; the tabs must stay the same there.
    const showSettings = canViewSettings ?? (permissions.canViewOwn || permissions.canViewAll);
    const tabs: SectionTab[] = [
      ...(showInbox ? [{ id: "inbox", label: ru ? "Входящие" : "Inbox", href: "/ad-sales/inbox", active: inboxActive, badge: facets.data?.unread, badgeTitle: ru ? "Непрочитанные диалоги" : tx("Unread conversations") }] : []),
      ...primary.filter(([key]) => key !== "nav.deals" || showSales).map(([key, href]) => ({
        id: key, label: ru ? navRu[key] : crmText(key), href,
        active: key === "nav.contacts" ? contactsActive : pathname === href || pathname.startsWith(`${href}/`),
      })),
      ...(showSettings ? [{ id: "settings", label: settings, href: "/ad-sales/settings", active: pathname === "/ad-sales/settings" }] : []),
    ];
    if (!inboxLayout) return <><SectionTabs label={t("crmClients.navigation")} tabs={tabs} /><div className={styles.extras}><CrmSaleReturnLink /><CrmAiUsage /></div></>;
    return <>{!threadOpen && <div className={styles.inboxTabs}><SectionTabs label={t("crmClients.navigation")} tabs={tabs} /></div>}<InboxBarSpace chatOpen={threadOpen} /></>;
  }
  return (
    <nav
      aria-label={t("crmClients.navigation")}
      data-crm-inbox-navigation={inboxLayout || undefined} className={inboxLayout ? styles.inboxNavigation : "mb-5 overflow-hidden rounded-[18px] border border-neutral-800 bg-[#111111]"}
      data-thread-open={threadOpen}
    >
      <div ref={tabsRef} className={inboxLayout ? styles.links : "relative flex overflow-x-auto px-2"}>
        {showInbox ? (
          <Link
            href="/ad-sales/inbox"
            aria-current={
              pathname.startsWith("/ad-sales/inbox") ? "page" : undefined
            }
            className={linkClass(pathname.startsWith("/ad-sales/inbox"))}
          >
            <Inbox size={16} />
            <span>{ru ? "Входящие" : tx("Inbox")}</span>
            {facets.data?.unread ? (
              <span title={ru ? "Непрочитанные диалоги" : tx("Unread conversations")} className="rounded-full bg-blue-500/20 px-1.5 text-xs text-blue-200">
                {facets.data.unread}
              </span>
            ) : null}
          </Link>
        ) : null}
        {primary
          .filter(
            ([copyKey]) =>
              copyKey !== "nav.deals" || showSales,
          )
          .map(([copyKey, href, Icon]) => {
            const active =
              copyKey === "nav.contacts"
                ? contactsActive
                : pathname === href || pathname.startsWith(`${href}/`);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={linkClass(active)}
              >
                <Icon size={16} />
                <span>{ru ? navRu[copyKey] : crmText(copyKey)}</span>
              </Link>
            );
          })}
        {canViewSettings ? (
          <Link
            href="/ad-sales/settings"
            aria-current={
              pathname === "/ad-sales/settings" ? "page" : undefined
            }
            className={linkClass(pathname === "/ad-sales/settings")}
          >
            <Settings2 size={16} />
            <span>{i18n?.t("crm.settings.nav") ?? tx("Settings")}</span>
          </Link>
        ) : null}
      </div>
      {!inboxLayout && <><CrmSaleReturnLink /><CrmAiUsage /></>}
    </nav>
  );
}

function linkClass(active: boolean) {
  return `relative inline-flex h-14 shrink-0 items-center gap-2 px-4 text-sm font-medium transition ${
    active
      ? "text-white after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:bg-blue-500"
      : "text-neutral-400 hover:text-white"
  }`;
}
