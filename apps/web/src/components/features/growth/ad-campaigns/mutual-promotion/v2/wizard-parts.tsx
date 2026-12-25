"use client";

import { ChevronDown } from "lucide-react";
import { useState, type ComponentProps, type CSSProperties, type ReactNode } from "react";
import { useOptionalI18n } from "@/providers/i18n-provider";
import styles from "./promotion-wizard.module.css";

/** Picks the interface language inline, the way the shared v2 windows do. */
export function useCopy() {
  const ru = useOptionalI18n()?.locale === "ru";
  return {
    locale: ru ? "ru" : "en",
    say: (russian: string, english: string) => ru ? russian : english,
    /** "3 канала" / "3 channels": Russian needs three forms, English two. */
    count: (value: number, russian: readonly [string, string, string], english: readonly [string, string]) => {
      const form = new Intl.PluralRules(ru ? "ru" : "en").select(value);
      const word = ru ? russian[form === "one" ? 0 : form === "few" ? 1 : 2] : english[form === "one" ? 0 : 1];
      return `${value.toLocaleString(ru ? "ru" : "en")} ${word}`;
    },
  };
}
export type Copy = ReturnType<typeof useCopy>;

export const channelsCount = (copy: Copy, value: number) =>
  copy.count(value, ["канал", "канала", "каналов"], ["channel", "channels"]);

export function Avatar({ name, photoUrl, channel, small }: { name: string; photoUrl?: string | null; channel?: boolean; small?: boolean }) {
  const [failed, setFailed] = useState<string | null>(null);
  const letters = name.replace(/[^\p{L}\p{N}\s]/gu, " ").trim().split(/\s+/).slice(0, channel ? 1 : 2)
    .map((word) => Array.from(word)[0] ?? "").join("").toUpperCase() || "•";
  const hue = Array.from(name).reduce((sum, char) => (sum * 31 + char.codePointAt(0)!) % 360, 7);
  return <span aria-hidden className={styles.avatar} data-channel={channel} data-small={small} style={{ "--h": hue } as CSSProperties}>
    {photoUrl && photoUrl !== failed
      // eslint-disable-next-line @next/next/no-img-element
      ? <img src={photoUrl} alt="" loading="lazy" onError={() => setFailed(photoUrl)} />
      : letters}
  </span>;
}

export function PickRow({ left, title, caption, right, ...button }:
  Omit<ComponentProps<"button">, "title"> & { left?: ReactNode; title: ReactNode; caption?: ReactNode; right?: ReactNode }) {
  return <button type="button" {...button} className={styles.row}>
    {left}
    <span className={styles.grow}><b>{title}</b>{caption && <small>{caption}</small>}</span>
    {right}
  </button>;
}

export function RowIcon({ tone, children }: { tone: string; children: ReactNode }) {
  return <span aria-hidden className={`${styles.icon} ${tone}`}>{children}</span>;
}

export function LabelledInput({ label, ...input }: ComponentProps<"input"> & { label: string }) {
  return <label className={styles.input}><span>{label}</span><input autoComplete="off" {...input} /></label>;
}

export function Fold({ title, open, children }: { title: string; open?: boolean; children: ReactNode }) {
  return <details className={styles.fold} open={open}>
    <summary>{title}<ChevronDown size={18} aria-hidden /></summary>
    <div className="pb-3">{children}</div>
  </details>;
}

export function Warning({ title, children, action, onAction }: { title: string; children?: ReactNode; action?: string; onAction?: () => void }) {
  return <div role="alert" className={styles.warn}>
    <b>{title}</b>{children}
    {action && <div><button type="button" onClick={onAction}>{action}</button></div>}
  </div>;
}
