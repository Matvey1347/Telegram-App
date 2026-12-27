"use client";

import Link from "@/components/navigation/link";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useAppearance } from "@/providers/appearance-provider";
import styles from "./section-tabs.module.css";

export type SectionTab = {
  id: string;
  label: ReactNode;
  active: boolean;
  /** A page with its own address; without it the tab calls `onSelect`. */
  href?: string;
  onSelect?: () => void;
  badge?: number;
  badgeTitle?: string;
};

export function useIsV2() {
  return useAppearance().appearance.design === "v2";
}

/** Switch between the sub-pages of one section in the v2 design: underlined text tabs in one scrolling row. */
export function SectionTabs({ label, tabs, action, trailing }: {
  label: string;
  tabs: readonly SectionTab[];
  /** The small main button of the page; it stays at the end of the tabs row at every width. */
  action?: ReactNode;
  trailing?: ReactNode;
}) {
  const rowRef = useRef<HTMLElement>(null);
  const activeId = tabs.find((tab) => tab.active)?.id;
  useLayoutEffect(() => {
    const row = rowRef.current;
    const active = row?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!row || !active) return;
    // Moves only the row, never the page.
    const showActive = () => { row.scrollLeft = active.offsetLeft - (row.clientWidth - active.offsetWidth) / 2; };
    showActive();
    if (typeof ResizeObserver === "undefined") return;
    // The tabs get wider once the interface font is in; without this the last one slips out of sight again.
    const observer = new ResizeObserver(showActive);
    observer.observe(active);
    return () => observer.disconnect();
  }, [activeId]);
  return (
    <div className={styles.wrap} data-v2-section-tabs data-action={action ? true : undefined}>
      <nav ref={rowRef} aria-label={label} className={styles.row}>
        <div className={styles.track} data-v2-tab-track>
          {tabs.map((tab) => {
            const props = { "aria-current": tab.active ? ("page" as const) : undefined, className: styles.tab };
            const content = <>{tab.label}{tab.badge ? <span title={tab.badgeTitle} className={styles.badge}>{tab.badge}</span> : null}</>;
            return tab.href
              ? <Link key={tab.id} href={tab.href} {...props}>{content}</Link>
              : <button key={tab.id} type="button" onClick={tab.onSelect} {...props}>{content}</button>;
          })}
        </div>
      </nav>
      {action ? <div className={styles.action}>{action}</div> : null}
      {trailing ? <div className={styles.trailing}>{trailing}</div> : null}
    </div>
  );
}

/** The inbox measures this strip to end its list above the bottom bar; an open chat hides the bar. */
export function InboxBarSpace({ chatOpen }: { chatOpen: boolean }) {
  return chatOpen ? null : <div aria-hidden="true" data-crm-inbox-navigation className={styles.barSpace} />;
}
