"use client";

import { ChevronDown } from "lucide-react";
import { useState, type ComponentProps, type CSSProperties, type ReactNode } from "react";
import { StepField } from "@/components/ui/v2/step-parts";
import { initials } from "@/lib/initials";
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
  // The same colour and letters as in the sale window and the calendar.
  const hue = Array.from(name).reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 360, 0);
  return <span aria-hidden className={styles.avatar} data-channel={channel} data-small={small} style={{ "--h": hue } as CSSProperties}>
    {photoUrl && photoUrl !== failed
      // eslint-disable-next-line @next/next/no-img-element
      ? <img src={photoUrl} alt="" loading="lazy" onError={() => setFailed(photoUrl)} />
      : initials(name)}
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
  return <StepField label={label}><input autoComplete="off" {...input} /></StepField>;
}

export function Fold({ title, open, children }: { title: string; open?: boolean; children: ReactNode }) {
  return <details className={styles.fold} open={open}>
    <summary>{title}<ChevronDown size={18} aria-hidden /></summary>
    <div className="pb-3">{children}</div>
  </details>;
}

export function Warning({ title, children, action, onAction, keep, onKeep }: {
  title: string; children?: ReactNode; action?: string; onAction?: () => void; keep?: string; onKeep?: () => void;
}) {
  return <div role="alert" className={styles.warn}>
    <b>{title}</b>{children}
    {action && <div><button type="button" onClick={onAction}>{action}</button>
      {keep && <button type="button" className="ml-2" onClick={onKeep}>{keep}</button>}</div>}
  </div>;
}

/** Saved slots as chips inside a chip row: a taken one is shown but cannot be chosen. */
export function SlotChips({ options, value, onPick }: {
  options: readonly { time: string; taken: boolean; title: string }[]; value: string; onPick: (time: string) => void;
}) {
  const { say } = useCopy();
  return <>{options.map(({ time, taken, title }) => {
    const state = taken ? say("занят", "taken") : say("свободен", "free");
    return <button key={time} type="button" aria-label={`${time}, ${state}`} aria-pressed={time === value} disabled={taken}
      title={title || undefined} onClick={() => onPick(time)}>{time}<small>{state}</small></button>;
  })}</>;
}
