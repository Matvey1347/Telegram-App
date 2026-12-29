import { Handshake, Wallet } from "lucide-react";
import styles from "./network-default-badge.module.css";

/** Uses the same icons and theme tones as the corresponding actions in the create menu. */
export function NetworkDefaultBadge({ kind, label, description }: {
  kind: "vp" | "leads";
  label: string;
  description: string;
}) {
  const Icon = kind === "vp" ? Handshake : Wallet;
  const tone = kind === "vp" ? "bg-violet-950 text-violet-300" : `bg-emerald-950 text-emerald-300 ${styles.leads}`;
  return <span role="img" data-network-default={kind} title={description} aria-label={description}
    className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 py-0.5 text-[11px] font-semibold ${tone}`}>
    <Icon size={13} strokeWidth={1.8} aria-hidden="true" />{label}
  </span>;
}
