"use client";

import Link from "@/components/navigation/link";
import { Plus } from "lucide-react";
import { useI18n } from "@/providers/i18n-provider";
import { routeIsActive, visibleNavigation, type NavigationAccess } from "../navigation-model";
import styles from "./bottom-bar.module.css";

/** Overview, Ads, ＋, Posts, Finance; a section the member may not open gives its place to the next one. */
const PREFERRED = ["/", "/ad-campaigns", "/telegram-posts", "/finance"];
const SPARE = ["/ad-sales", "/ad-sales/leads", "/publication-calendar", "/telegram-channels", "/telegram-bots", "/settings"];

export function bottomBarItems(access: NavigationAccess) {
  const { primary, groups } = visibleNavigation(access);
  const allowed = [...primary, ...groups.flatMap((group) => group.children)];
  const find = (href: string) => allowed.find((item) => item.href === href);
  const spare = SPARE.flatMap((href) => find(href) ?? []);
  return PREFERRED.flatMap((href) => find(href) ?? spare.shift() ?? []);
}

export function BottomBar({ pathname, access, createOpen, onCreate }: {
  pathname: string;
  access: NavigationAccess;
  createOpen: boolean;
  /** Absent when the member may not create anything: the bar then has no "＋". */
  onCreate?: () => void;
}) {
  const { t } = useI18n();
  const items = bottomBarItems(access);
  const middle = Math.ceil(items.length / 2);
  const renderItem = ({ href, label, icon: Icon }: (typeof items)[number]) => {
    const active = routeIsActive(pathname, href);
    return (
      <Link key={href} href={href} aria-current={active ? "page" : undefined} className={styles.item}>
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
