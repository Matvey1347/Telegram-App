import { ArrowDownLeft, ArrowLeftRight, ArrowUpLeft } from "lucide-react";
import styles from "./money.module.css";

export function Direction({ kind }: { kind: "income" | "expense" | "transfer" }) {
  const Icon = { income: ArrowDownLeft, expense: ArrowUpLeft, transfer: ArrowLeftRight }[kind];
  return <span className={styles.icon} data-kind={kind}><Icon size={20} /></span>;
}
