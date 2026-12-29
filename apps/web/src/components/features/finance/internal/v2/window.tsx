import type { ComponentProps, ReactNode } from "react";
import { ChevronRight, Pencil } from "lucide-react";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { Modal } from "@/components/ui/v2/primitives";
import { useI18n } from "@/providers/i18n-provider";
import styles from "./money.module.css";

/** A window of Money over the page. */
export function Window({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const { t } = useI18n();
  return <Modal open onClose={onClose} title={title} closeLabel={t("money.close")}>
    <div className={styles.window}>{children}</div>
  </Modal>;
}

export function Heading({ children }: { children: ReactNode }) {
  return <h3 className={styles.heading}>{children}</h3>;
}

/** The chosen icon of an account or a category, as large as the drawn ones and without a plate. */
export function EntityIcon(props: Pick<ComponentProps<typeof IconAvatar>, "icon" | "label">) {
  // The name stands next to it, so the icon is not read out.
  return <span aria-hidden className="flex shrink-0"><IconAvatar {...props} decorative bordered={false} className="!bg-transparent !text-[22px] !leading-none" /></span>;
}

/** One line of a window: opens something further, or only shows without `onClick`. */
export function WindowRow({ icon, title, caption, value, disabled, onClick }: {
  icon?: ReactNode; title: ReactNode; caption?: ReactNode; value?: ReactNode; disabled?: boolean; onClick?: () => void;
}) {
  const body = <>
    {icon}
    <span className="min-w-0 flex-1">{title}{caption && <span className={styles.caption}>{caption}</span>}</span>
  </>;
  if (!onClick) return <div className={styles.row}>{body}{value}</div>;
  return <button type="button" className={styles.row} disabled={disabled} onClick={onClick}>
    {body}
    {value ?? <ChevronRight size={16} aria-hidden className="shrink-0 text-neutral-500" />}
  </button>;
}

/** One chosen item: what it is, delete, then edit. */
export function Detail({ title, onClose, children, remove, edit }: {
  title: string; onClose: () => void; children?: ReactNode;
  remove?: { label: string; onClick: () => void }; edit?: { caption?: string; onClick: () => void };
}) {
  const { t } = useI18n();
  return <Window title={title} onClose={onClose}>
    {children}
    {remove && <button type="button" className={styles.remove} onClick={() => { onClose(); remove.onClick(); }}>{remove.label}</button>}
    {edit && <WindowRow icon={<span className={styles.icon}><Pencil strokeWidth={1.6} /></span>} title={t("money.edit")}
      caption={edit.caption} onClick={() => { onClose(); edit.onClick(); }} />}
  </Window>;
}

export function Figures({ rows }: { rows: [label: string, value: ReactNode][] }) {
  return <dl className={styles.figures}>{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}
