import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight } from "lucide-react";
import styles from "./money.module.css";

/** Income goes up to the right, an expense down to the left, a transfer both ways. `label` says it in words where the text around does not. */
export function Direction({ kind, label }: { kind: "income" | "expense" | "transfer"; label?: string }) {
  const Icon = { income: ArrowUpRight, expense: ArrowDownLeft, transfer: ArrowLeftRight }[kind];
  return <span className={styles.icon} data-kind={kind} {...(label && { role: "img", "aria-label": label })}><Icon aria-hidden /></span>;
}
