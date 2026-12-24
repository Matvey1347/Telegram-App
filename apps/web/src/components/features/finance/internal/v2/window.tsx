import type { ReactNode } from "react";
import { ChevronRight, Pencil } from "lucide-react";
import { Modal } from "@/components/ui/v2/primitives";
import { useOptionalI18n } from "@/providers/i18n-provider";
import styles from "./money.module.css";

/** A window of Money over the page. */
export function Window({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ru = useOptionalI18n()?.locale === "ru";
  return <Modal open onClose={onClose} title={title} closeLabel={ru ? "Закрыть" : "Close"}>
    <div className={styles.window}>{children}</div>
  </Modal>;
}

export function Heading({ children }: { children: ReactNode }) {
  return <h3 className={styles.heading}>{children}</h3>;
}

/** One line of a window: opens something further. */
export function WindowRow({ icon, title, caption, value, onClick }: {
  icon?: ReactNode; title: ReactNode; caption?: ReactNode; value?: ReactNode; onClick: () => void;
}) {
  return <button type="button" className={styles.row} onClick={onClick}>
    {icon}
    <span className="min-w-0 flex-1">{title}{caption && <span className={styles.caption}>{caption}</span>}</span>
    {value ?? <ChevronRight size={16} aria-hidden className="shrink-0 text-neutral-500" />}
  </button>;
}

/** One chosen item: what it is, delete, then edit. */
export function Detail({ title, onClose, children, remove, edit }: {
  title: string; onClose: () => void; children?: ReactNode;
  remove?: { label: string; onClick: () => void }; edit: { caption?: string; onClick: () => void };
}) {
  const ru = useOptionalI18n()?.locale === "ru";
  return <Window title={title} onClose={onClose}>
    {children}
    {remove && <button type="button" className={styles.remove} onClick={() => { onClose(); remove.onClick(); }}>{remove.label}</button>}
    <WindowRow icon={<span className={styles.icon}><Pencil size={18} /></span>} title={ru ? "Изменить" : "Edit"}
      caption={edit.caption} onClick={() => { onClose(); edit.onClick(); }} />
  </Window>;
}

export function Figures({ rows }: { rows: [label: string, value: ReactNode][] }) {
  return <dl className={styles.figures}>{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}
