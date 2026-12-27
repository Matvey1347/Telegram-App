"use client";

import { LoaderCircle, Plus, X } from "lucide-react";
import { useEffect, useEffectEvent, type ComponentProps, type ReactNode } from "react";
import { CardActionsMenu } from "../card-actions-menu";
import { Input as TextInput } from "../text-fields";

export { Modal } from "./modal";
export { Select } from "./select";

export function Button({ loading, variant = "primary", className = "", children, ...props }:
  ComponentProps<"button"> & { loading?: boolean; variant?: "primary" | "secondary" | "danger" | "danger-soft" }) {
  return <button type="button" {...props} className={`nx-btn ${className}`} data-variant={variant}
    disabled={loading || props.disabled} aria-busy={loading || undefined}>
    {loading && <LoaderCircle size={18} aria-hidden className="animate-spin" />}{children}
  </button>;
}

/** The one "add" action of a page: small, at the end of the title or tabs row, never as wide as the page. */
export function AddButton({ label, className = "", ...props }: Omit<ComponentProps<typeof Button>, "children" | "variant"> & { label: string }) {
  return <Button {...props} className={`nx-add ${className}`} aria-label={label} title={label}>
    <Plus size={18} aria-hidden /><span>{label}</span>
  </Button>;
}

export function Input({ className = "", ...props }: ComponentProps<typeof TextInput>) {
  return <TextInput {...props} className={`nx-field ${className}`} />;
}

export function Textarea({ className = "", ...props }: ComponentProps<"textarea">) {
  return <textarea {...props} className={`nx-field ${className}`} />;
}

export function FormField({ label, required, error, children }: ComponentProps<typeof import("../text-fields").FormField>) {
  return <label className="block text-sm text-neutral-300">{label}{required && " *"}
    {children}{error && <span role="alert" className="block text-rose-300">{error}</span>}
  </label>;
}

export function SegmentedControl<T extends string>({ options, value, onChange, disabled, ariaLabel, tabs }:
  ComponentProps<typeof import("../segmented-control").SegmentedControl<T>> & { tabs?: boolean }) {
  return <div role="group" aria-label={ariaLabel} className={tabs ? "nx-tabs" : "nx-chips"}>
    {options.map(o => <button key={o.value} type="button" disabled={disabled} aria-pressed={o.value === value}
      onClick={() => onChange(o.value)}>{o.icon}{o.label}</button>)}
  </div>;
}

export function PageHeader({ title, subtitle, action, menu, filter }: ComponentProps<typeof import("../surface-primitives").PageHeader>
  & { menu?: { label: string; children: ReactNode }; filter?: { label: string; clear: () => void } }) {
  return <div className="flex flex-wrap items-center gap-2">
    <h1 className="mr-auto text-[30px] font-[710] tracking-[-.045em] lg:text-[40px]">{title}</h1>
    {action}{menu && <CardActionsMenu {...menu} triggerClassName="nx-more" />}
    {subtitle && <p className="w-full text-neutral-500">{subtitle}</p>}
    {filter && <Button variant="secondary" onClick={filter.clear}>{filter.label}<X size={16} /></Button>}
  </div>;
}

export function Card({ className = "", ...props }: ComponentProps<"div">) {
  return <div {...props} className={`rounded-2xl border border-neutral-800 bg-neutral-900 p-4 ${className}`} />;
}

export function Row({ avatar, title, caption, amount, status }:
  { avatar?: ReactNode; title: ReactNode; caption?: ReactNode; amount?: ReactNode; status?: ReactNode }) {
  return <div className="flex items-center gap-3 border-b border-neutral-800 py-3 text-[15px] font-[640] last:border-0">
    {avatar && <div className="size-10 shrink-0">{avatar}</div>}
    <div className="min-w-0 flex-1 wrap-anywhere">{title}<div className="text-[13px] font-normal text-neutral-500">{caption}</div></div>
    <div className="max-w-1/2 text-right wrap-anywhere tabular-nums">{amount}<div>{status}</div></div>
  </div>;
}

const tones = {
  paid: "bg-blue-950 text-blue-300", waiting: "bg-amber-950 text-amber-300", error: "bg-rose-950 text-rose-300",
  info: "bg-sky-950 text-sky-300", vp: "bg-violet-950 text-violet-300", muted: "bg-neutral-800 text-neutral-300",
};
export function StatusPill({ value, tone = "muted" }: { value: string; tone?: keyof typeof tones }) {
  return <span className={`inline-block rounded-full px-2 py-1 text-[13px] font-medium ${tones[tone]}`}>{value}</span>;
}

export function UndoBar({ id, message, label, onUndo, onClose }:
  { id: string | number; message: string; label: string; onUndo: () => void; onClose: () => void }) {
  const expire = useEffectEvent(onClose);
  useEffect(() => {
    const timer = window.setTimeout(() => expire(), 7000);
    return () => clearTimeout(timer);
  }, [id, message]);
  return <div role="status" className="nx-undo">{message}
    <button type="button" onClick={() => { onClose(); onUndo(); }}>{label}</button>
  </div>;
}
