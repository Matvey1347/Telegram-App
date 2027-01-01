"use client";

import Link from "@/components/navigation/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { Plus } from "lucide-react";
import { crmTabFromPathname } from "@/lib/features/growth/crm-remembered-tab";
import { useI18n } from "@/providers/i18n-provider";
import { routeIsActive, visibleNavigation, type NavigationAccess } from "../navigation-model";
import styles from "./bottom-bar.module.css";

/** Overview, Ads, ＋, CRM, Finance; a section the member may not open gives its place to the next one. */
const PREFERRED = ["/", "/ad-campaigns", "/ad-sales", "/finance"];
const SPARE = ["/ad-sales/leads", "/publication-calendar", "/telegram-channels", "/telegram-bots", "/settings"];
const CRM_CHANGED = "nexeloq-last-crm-changed";
function subscribeCrm(onChange: () => void) {
  window.addEventListener(CRM_CHANGED, onChange);
  window.addEventListener("storage", onChange);
  return () => { window.removeEventListener(CRM_CHANGED, onChange); window.removeEventListener("storage", onChange); };
}

export function bottomBarItems(access: NavigationAccess) {
  const { primary, groups } = visibleNavigation(access);
  const allowed = [...primary, ...groups.flatMap((group) => group.children)];
  const find = (href: string) => allowed.find((item) => item.href === href);
  const spare = SPARE.flatMap((href) => find(href) ?? []);
  return PREFERRED.flatMap((href) => find(href) ?? spare.shift() ?? []);
}

export function BottomBar({ pathname, workspaceId, userId, isOwner, access, createOpen, onCreate }: {
  pathname: string;
  workspaceId?: string | null;
  userId?: string | null;
  isOwner?: boolean;
  access: NavigationAccess;
  createOpen: boolean;
  /** Absent when the member may not create anything: the bar then has no "＋". */
  onCreate?: () => void;
}) {
  const { t } = useI18n();
  const search = useSearchParams().toString();
  const key = workspaceId && userId ? `nexeloq-last-crm:${encodeURIComponent(userId)}:${encodeURIComponent(workspaceId)}` : null;
  const previousKey = useRef(key);
  const lastCrm = useSyncExternalStore(subscribeCrm, () => {
    try { return key ? localStorage.getItem(key) : null; } catch { return null; }
  }, () => null);
  useEffect(() => {
    const changedWorkspace = previousKey.current && key && previousKey.current !== key;
    if (key) previousKey.current = key;
    if (changedWorkspace) return;
    if (!key || !crmTabFromPathname(pathname)) return;
    try {
      const params = new URLSearchParams(search);
      for (const name of [...params.keys()]) if (name.startsWith("create-")) params.delete(name);
      if (params.has("createDeal")) { params.delete("createDeal"); params.delete("contactId"); }
      params.delete("open"); params.delete("returnTo");
      const query = params.toString();
      localStorage.setItem(key, `${pathname}${query ? `?${query}` : ""}`);
      window.dispatchEvent(new Event(CRM_CHANGED));
    } catch { /* Storage is optional. */ }
  }, [key, pathname, search]);
  const items = bottomBarItems(access);
  const middle = Math.ceil(items.length / 2);
  const renderItem = ({ href, label, icon: Icon }: (typeof items)[number]) => {
    const active = routeIsActive(pathname, href) || (href === "/ad-campaigns" && routeIsActive(pathname, "/promos"));
    const tab = lastCrm ? crmTabFromPathname(lastCrm.split("?")[0]) : null;
    const permissions = access.effectivePermissionKeys;
    const allowed = !permissions || isOwner || (tab === "leads" ? permissions.includes("adSales.leads.view") : tab === "sales" ? permissions.includes("adSales.sales.view") : permissions.some((p) => p === "adSales.crm.viewOwn" || p === "adSales.crm.viewAny"));
    const restore = (href === "/ad-sales" || href === "/ad-sales/leads") && tab && allowed && (href !== "/ad-sales/leads" || tab === "leads");
    return (
      <Link key={href} href={restore ? lastCrm! : href} aria-current={active ? "page" : undefined} className={styles.item}>
        <Icon size={22} strokeWidth={active ? 2.2 : 1.8} aria-hidden="true" />
        <span>{t(label)}</span>
      </Link>
    );
  };
  return (
    <nav className={styles.bar} data-v2-bottom-bar aria-label={t("navigation.quick")}>
      {items.slice(0, middle).map(renderItem)}
      {onCreate && (
        <button type="button" className={styles.create} aria-label={t("navigation.create")} aria-haspopup="dialog"
          aria-expanded={createOpen} aria-controls="v2-create" onClick={onCreate}>
          <Plus size={26} aria-hidden="true" />
        </button>
      )}
      {items.slice(middle).map(renderItem)}
    </nav>
  );
}
