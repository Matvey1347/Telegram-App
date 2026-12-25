"use client";

import type { ReactNode } from "react";
import Link from "@/components/navigation/link";
import { ChevronRight } from "lucide-react";
import { useI18n } from "@/providers/i18n-provider";
import type { CreateAction } from "./create-actions";
import { useSlidePanel } from "./use-slide-panel";
import styles from "./create-sheet.module.css";

/** A sheet that slides up from the bottom on phones and opens centred on desktop. */
export function SlideSheet({ id, open, heading, caption, onClose, children }: {
  id: string; open: boolean; heading: string; caption?: string; onClose: () => void; children: ReactNode;
}) {
  const { t } = useI18n();
  const panelRef = useSlidePanel<HTMLDivElement>(open, onClose);
  return (
    <div className={styles.layer} data-open={open} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={panelRef} id={id} role={open ? "dialog" : undefined} aria-modal={open || undefined} aria-label={heading} tabIndex={-1} className={styles.sheet}>
        <div className={styles.head}>
          <button type="button" onClick={onClose}>{t("navigation.create.close")}</button>
          <b>{heading}</b>
        </div>
        {caption && <p className={styles.caption}>{caption}</p>}
        {children}
      </div>
    </div>
  );
}

/** "＋" menu: what can be added, here or for one free place. */
export function CreateSheet({ open, actions, onClose, id = "v2-create", title, caption }: {
  open: boolean; actions: readonly (CreateAction & { onPick?: () => void })[]; onClose: () => void; id?: string; title?: string; caption?: string;
}) {
  const { t } = useI18n();
  return (
    <SlideSheet id={id} open={open} onClose={onClose} heading={title ?? t("navigation.create")} caption={caption}>
      {actions.map(({ kind, label, Icon, tone, href, onPick }) => {
        const row = <>
          <span className={styles.icon} data-tone={tone}><Icon size={20} strokeWidth={1.8} aria-hidden="true" /></span>
          <span>{t(label)}</span>
          <ChevronRight size={16} aria-hidden="true" className={styles.chevron} />
        </>;
        // A row with `onPick` opens its window right here, without leaving the page.
        return onPick
          ? <button key={kind} type="button" className={styles.row} onClick={onPick}>{row}</button>
          : <Link key={kind} href={href} prefetch={false} className={styles.row} onClick={onClose}>{row}</Link>;
      })}
    </SlideSheet>
  );
}
