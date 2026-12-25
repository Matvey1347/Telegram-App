"use client";

import { useLayoutEffect, useRef } from "react";
import Link from "@/components/navigation/link";
import { ChevronRight } from "lucide-react";
import { useI18n } from "@/providers/i18n-provider";
import type { CreateSlot } from "@/hooks/use-create-request";
import type { CreateAction } from "./create-actions";
import { IN_PLACE_KINDS, useCreateWindow } from "./create-window-host";
import { useSlidePanel } from "./use-slide-panel";
import styles from "./create-sheet.module.css";

/**
 * "＋" menu: slides up from the bottom on phones, opens centred on desktop. A row whose window can
 * open over this page is a button and leaves the address alone; `slot` is the free place it fills in.
 */
export function CreateSheet({ open, actions, onClose, id = "v2-create", title, caption, slot = null }: {
  open: boolean; actions: readonly CreateAction[]; onClose: () => void; id?: string; title?: string; caption?: string; slot?: CreateSlot | null;
}) {
  const { t } = useI18n();
  const openWindow = useCreateWindow();
  const heading = title ?? t("navigation.create");
  // A layout effect runs before the panel takes the focus: this is still the button that opened the menu.
  const opener = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (open) opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }, [open]);
  const panelRef = useSlidePanel<HTMLDivElement>(open, onClose);
  return (
    <div className={styles.layer} data-open={open} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={panelRef} id={id} role={open ? "dialog" : undefined} aria-modal={open || undefined} aria-label={heading} tabIndex={-1} className={styles.sheet}>
        <div className={styles.head}>
          <button type="button" onClick={onClose}>{t("navigation.create.close")}</button>
          <b>{heading}</b>
        </div>
        {caption && <p className={styles.caption}>{caption}</p>}
        {actions.map(({ kind, label, Icon, tone, href }) => {
          const row = <>
            <span className={styles.icon} data-tone={tone}><Icon size={20} strokeWidth={1.8} aria-hidden="true" /></span>
            <span>{t(label)}</span>
            <ChevronRight size={16} aria-hidden="true" className={styles.chevron} />
          </>;
          return openWindow && IN_PLACE_KINDS.includes(kind)
            ? <button key={kind} type="button" className={styles.row} onClick={() => { onClose(); openWindow(kind, slot, opener.current); }}>{row}</button>
            : <Link key={kind} href={href} prefetch={false} className={styles.row} onClick={onClose}>{row}</Link>;
        })}
      </div>
    </div>
  );
}
