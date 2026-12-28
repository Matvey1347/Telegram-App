"use client";

import Link from "@/components/navigation/link";
import { useSearchParams } from "next/navigation";
import { useId, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { useRememberedTab } from "@/hooks/use-remembered-tab";
import { CRM_REMEMBERED_TABS, CRM_REMEMBERED_TAB_SCOPE, crmTabPath } from "@/lib/features/growth/crm-remembered-tab";
import { useI18n } from "@/providers/i18n-provider";
import type { NavigationAccess, NavigationItem } from "../navigation-model";
import { sectionIsActive, sectionsV2 } from "./sections-v2";
import { activeSubPage, ADS_SECTION_IDS, SECTION_ENTRY, subPagesFor } from "./sub-pages";
import { useOpenSections } from "./use-open-sections";
import styles from "./navigation-v2.module.css";

/** Height-animated body; closed content leaves the tab order. */
function Collapse({ id, open, children }: { id: string; open: boolean; children: ReactNode }) {
  return (
    <div id={id} className={styles.collapse} data-open={open} inert={!open}>
      <div>{children}</div>
    </div>
  );
}

/** The app menu: the same sections and access rules as the classic one, with sub-pages that fold out. */
export function NavigationV2({ pathname, workspaceId, access }: {
  pathname: string;
  workspaceId?: string | null;
  access: NavigationAccess;
}) {
  const { t } = useI18n();
  const baseId = useId();
  const params = useSearchParams();
  // The ads page resolves its tab from the address, then from this device-local memory.
  const [adsSection] = useRememberedTab({
    scope: "ads-section",
    workspaceId,
    allowedValues: ADS_SECTION_IDS,
    defaultValue: "campaigns",
  });
  const { isOpen, setOpen } = useOpenSections();
  const [crmTab] = useRememberedTab({
    scope: CRM_REMEMBERED_TAB_SCOPE,
    workspaceId,
    allowedValues: CRM_REMEMBERED_TABS,
    defaultValue: "contacts",
  });
  const { primary, groups } = sectionsV2(access);

  const renderItem = (item: NavigationItem) => {
    const Icon = item.icon;
    const active = sectionIsActive(pathname, item.href);
    const subPages = subPagesFor(item.href, access);
    const current = active ? activeSubPage(item.href, pathname, params, adsSection) : null;
    const open = isOpen(item.href, active);
    const bodyId = `${baseId}${item.href}`;
    return (
      <div key={item.href}>
        <div className={styles.row} data-active={active}>
          <Link
            href={item.href === "/ad-sales" ? crmTabPath(crmTab) : SECTION_ENTRY[item.href] ?? item.href}
            title={t(item.label)}
            aria-current={active ? "page" : undefined}
            className={styles.link}
          >
            <Icon size={20} strokeWidth={1.8} aria-hidden="true" />
            <span className={styles.label}>{t(item.label)}</span>
          </Link>
          {subPages.length > 0 && (
            <button
              type="button"
              className={styles.toggle}
              aria-expanded={open}
              aria-controls={bodyId}
              aria-label={`${t(item.label)}: ${t("navigation.subPages")}`}
              onClick={() => setOpen(item.href, !open)}
            >
              <ChevronDown size={16} aria-hidden="true" />
            </button>
          )}
        </div>
        {subPages.length > 0 && (
          <Collapse id={bodyId} open={open}>
            {subPages.map((page) => (
              <Link
                key={page.id}
                href={page.href}
                aria-current={current === page.id ? "page" : undefined}
                className={styles.subLink}
              >
                {t(page.label)}
              </Link>
            ))}
          </Collapse>
        )}
      </div>
    );
  };

  return (
    <nav aria-label={t("navigation.primary")} className={`${styles.nav} app-scrollbar`}>
      {primary.map(renderItem)}
      {groups.map((group) => {
        if (group.label === "navigation.workspaceSettings") {
          return <div key={group.label} className={styles.group}>{group.children.map(renderItem)}</div>;
        }
        const open = isOpen(group.label, true);
        const bodyId = `${baseId}${group.label}`;
        return (
          <section key={group.label} aria-label={t(group.label)} className={styles.group}>
            <button
              type="button"
              className={styles.groupHead}
              aria-expanded={open}
              aria-controls={bodyId}
              onClick={() => setOpen(group.label, !open)}
            >
              <span>{t(group.label)}</span>
              <ChevronDown size={14} aria-hidden="true" />
            </button>
            <Collapse id={bodyId} open={open}>{group.children.map(renderItem)}</Collapse>
          </section>
        );
      })}
    </nav>
  );
}
