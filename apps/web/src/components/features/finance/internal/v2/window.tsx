import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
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
