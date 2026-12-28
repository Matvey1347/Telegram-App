"use client";

import { Archive, ArchiveRestore, LoaderCircle, Pencil, Trash2 } from "lucide-react";
import { CreateActionIcon } from "./create-action-icon";

export function Button({
  variant = "primary",
  loading = false,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "danger";
  /** Shows the in-button spinner and disables the button while an action runs. */
  loading?: boolean;
}) {
  const styles = {
    primary: "bg-blue-600 hover:bg-blue-500 text-white",
    secondary: "bg-neutral-700 hover:bg-neutral-600 text-white",
    danger: "bg-red-600 hover:bg-red-500 text-white",
  }[variant];
  return (
    <button
      {...props}
      disabled={props.disabled || loading}
      aria-busy={loading || props["aria-busy"] || undefined}
      className={`inline-flex min-w-0 items-center justify-center gap-2 whitespace-nowrap cursor-pointer rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-50 [&>svg]:size-4 [&>svg]:shrink-0 ${styles} ${props.className ?? ""}`}
    >
      {loading ? (
        <LoaderCircle aria-hidden="true" className="animate-spin" />
      ) : (
        <CreateActionIcon>{children}</CreateActionIcon>
      )}
      {children}
    </button>
  );
}
/** Shared visual track; also used inside rows that already act as the switch. */
export function SwitchTrack({ checked }: { checked: boolean }) {
  return <span aria-hidden="true" data-shared-switch className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition ${checked ? "bg-emerald-600" : "bg-neutral-600"}`}>
    <span className={`absolute h-5 w-5 rounded-full bg-[#fff] shadow-sm transition-all ${checked ? "left-[25px]" : "left-[3px]"}`} />
  </span>;
}
/** Native checkbox semantics for settings already wrapped by a label. */
export function SwitchInput({ checked = false, disabled, ...props }: Omit<React.InputHTMLAttributes<HTMLInputElement>, "type">) {
  return <span className={`relative inline-flex shrink-0 ${disabled ? "opacity-60" : ""}`}>
    <input {...props} type="checkbox" checked={checked} disabled={disabled}
      className="peer absolute inset-0 z-10 m-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed forced-colors:opacity-100" />
    <span className="rounded-full peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-emerald-500"><SwitchTrack checked={checked} /></span>
  </span>;
}
export function ToggleRow({
  checked, onChange, label, description, disabled = false, className = "",
  compact = false, loading = false, switchRole = false,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
  className?: string;
  /** Retained for existing callers; switches use the shared green action colour. */
  activeTone?: "blue" | "emerald";
  compact?: boolean;
  loading?: boolean;
  switchRole?: boolean;
}) {
  return (
    <div className={`flex min-h-11 items-center justify-between gap-3 ${compact ? "py-1" : "rounded-lg border border-neutral-800 bg-neutral-950/40 p-3"} ${className}`}>
      <div className="min-w-0">
        <p className="text-sm font-medium text-white">{label}</p>
        {description ? <p className="mt-1 text-sm text-neutral-400">{description}</p> : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {loading ? <LoaderCircle aria-hidden="true" size={16} className="animate-spin text-emerald-500" /> : null}
        <button type="button" disabled={disabled || loading} onClick={() => onChange(!checked)}
          role={switchRole ? "switch" : undefined} aria-checked={switchRole ? checked : undefined}
          aria-pressed={switchRole ? undefined : checked} aria-busy={loading || undefined} aria-label={label}
          className="relative inline-flex shrink-0 items-center rounded-full after:absolute after:inset-x-0 after:-inset-y-2 after:content-[''] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500 disabled:opacity-60">
          <SwitchTrack checked={checked} />
        </button>
      </div>
    </div>
  );
}

const iconButtonSizes = { sm: "h-8 w-8", md: "h-10 w-10", lg: "h-12 w-12" } as const;

const iconButtonKinds = {
  edit: { Glyph: Pencil, styles: "bg-blue-600 text-white hover:bg-blue-500" },
  delete: { Glyph: Trash2, styles: "border border-red-700 text-red-300 hover:bg-red-950" },
  archive: { Glyph: Archive, styles: "border border-neutral-700 text-neutral-200 hover:bg-neutral-800" },
  restore: { Glyph: ArchiveRestore, styles: "border border-neutral-700 text-neutral-200 hover:bg-neutral-800" },
} as const;

/** The one row icon button for the whole site: edit is blue like every primary action, delete is red outlined, archive and restore are neutral. */
export function IconButton({
  kind = "edit",
  size = "md",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  kind?: keyof typeof iconButtonKinds;
  size?: keyof typeof iconButtonSizes;
}) {
  const { Glyph, styles } = iconButtonKinds[kind];
  return (
    <button
      type="button"
      {...props}
      className={`inline-flex ${iconButtonSizes[size]} shrink-0 cursor-pointer items-center justify-center rounded-lg p-0 disabled:opacity-50 ${styles} ${props.className ?? ""}`}
    >
      <Glyph size={size === "sm" ? 14 : 16} />
    </button>
  );
}

/** Edit and delete side by side, the same everywhere; only the size changes. Delete is omitted without `onDelete`. */
export function EditDeleteActions({
  onEdit,
  editLabel,
  editTitle,
  onDelete,
  deleteLabel,
  deleteTitle,
  size = "md",
  disabled = false,
  className = "",
}: {
  onEdit?: () => void;
  editLabel: string;
  editTitle?: string;
  onDelete?: () => void;
  deleteLabel?: string;
  deleteTitle?: string;
  size?: keyof typeof iconButtonSizes;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div className={`flex shrink-0 items-center gap-2 ${className}`}>
      {onEdit && (
        <IconButton kind="edit" size={size} disabled={disabled} aria-label={editLabel} title={editTitle ?? editLabel} onClick={onEdit} />
      )}
      {onDelete && (
        <IconButton kind="delete" size={size} disabled={disabled} aria-label={deleteLabel ?? "Удалить"} title={deleteTitle ?? deleteLabel ?? "Удалить"} onClick={onDelete} />
      )}
    </div>
  );
}
