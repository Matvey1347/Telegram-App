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
export function ToggleRow({
  checked,
  onChange,
  label,
  description,
  disabled = false,
  className = "",
  activeTone = "emerald",
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
  className?: string;
  activeTone?: "blue" | "emerald";
}) {
  const activeClass =
    activeTone === "blue"
      ? "border-blue-500/70 bg-blue-500/20"
      : "border-emerald-500/70 bg-emerald-500/20";
  return (
    <div
      className={`flex items-center justify-between gap-3 rounded-lg border border-neutral-800 bg-neutral-950/40 p-3 ${className}`}
    >
      <div className="min-w-0">
        <p className="text-sm font-medium text-white">{label}</p>
        {description ? (
          <p className="mt-1 text-sm text-neutral-400">{description}</p>
        ) : null}
      </div>
      <button
        type="button"
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-8 w-14 shrink-0 items-center rounded-full border transition after:absolute after:inset-x-0 after:-inset-y-2 after:content-[''] disabled:opacity-50 ${
          checked ? activeClass : "border-neutral-700 bg-neutral-900"
        }`}
        aria-pressed={checked}
        aria-label={label}
      >
        <span
          className={`absolute h-6 w-6 rounded-full bg-white transition ${
            checked ? "left-7" : "left-1"
          }`}
        />
      </button>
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
