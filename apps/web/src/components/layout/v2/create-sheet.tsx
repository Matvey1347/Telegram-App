"use client";

import Link from "@/components/navigation/link";
import { ChevronRight } from "lucide-react";
import { useI18n } from "@/providers/i18n-provider";
import type { CreateAction } from "./create-actions";
import { useSlidePanel } from "./use-slide-panel";
import styles from "./create-sheet.module.css";

/** "＋" menu: slides up from the bottom on phones, opens centred on desktop. */
export function CreateSheet({ open, actions, onClose }: { open: boolean; actions: readonly CreateAction[]; onClose: () => void }) {
  const { t } = useI18n();
  const panelRef = useSlidePanel<HTMLDivElement>(open, onClose);
  return (
    <div className={styles.layer} data-open={open} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={panelRef} id="v2-create" role={open ? "dialog" : undefined} aria-modal={open || undefined} aria-label={t("navigation.create")} tabIndex={-1} className={styles.sheet}>
        <div className={styles.head}>
          <button type="button" onClick={onClose}>{t("navigation.create.close")}</button>
          <b>{t("navigation.create")}</b>
        </div>
        {actions.map(({ kind, label, Icon, tone, href }) => (
          <Link key={kind} href={href} prefetch={false} className={styles.row} onClick={onClose}>
            <span className={styles.icon} data-tone={tone}><Icon size={20} strokeWidth={1.8} aria-hidden="true" /></span>
            <span>{t(label)}</span>
            <ChevronRight size={16} aria-hidden="true" className={styles.chevron} />
          </Link>
        ))}
      </div>
    </div>
  );
}
