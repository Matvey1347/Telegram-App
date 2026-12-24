import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import styles from "./ai-posting-v2.module.css";

export function SettingsRow({ title, summary, mark, expanded, onClick }: {
  title: string;
  summary?: ReactNode;
  mark?: ReactNode;
  expanded?: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" className={styles.row} aria-expanded={expanded} onClick={onClick}>
      <span className={styles.rowText}>
        <b>{title}</b>
        {summary ? <small>{summary}</small> : null}
      </span>
      {mark}
      <ChevronRight size={18} aria-hidden="true" className={styles.chevron} />
    </button>
  );
}
