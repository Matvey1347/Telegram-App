"use client";

import Link from "@/components/navigation/link";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { MoreVertical, Pencil, Trash2 } from "lucide-react";
import { uiCopy } from "@/lib/ui-i18n";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useDismissiblePopover } from "@/hooks/use-dismissible-popover";

const ITEM = '[role="menuitem"]:not(:disabled)';
const itemClassName =
  "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm text-neutral-200 hover:bg-neutral-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-50";

export function CardMenuAction({
  label,
  icon,
  danger = false,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  icon: ReactNode;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      {...props}
      className={`${itemClassName} ${danger ? "text-rose-300 hover:bg-rose-950/40" : ""} ${props.className ?? ""}`}
    >
      {icon}
      {label}
    </button>
  );
}

export function CardMenuLink({
  label,
  href,
  icon,
  className = "",
  newTab = false,
}: {
  label: string;
  href: string;
  icon: ReactNode;
  className?: string;
  /** For addresses outside the app. */
  newTab?: boolean;
}) {
  return (
    <Link href={href} role="menuitem" className={`${itemClassName} ${className}`} {...(newTab ? { target: "_blank", rel: "noreferrer" } : {})}>
      {icon}
      {label}
    </Link>
  );
}

export function CardActionsMenu({
  label,
  children,
  keepMounted = false,
  triggerClassName = "",
  keyboard = false,
  onEdit,
  editLabel,
  onDelete,
  deleteLabel,
}: {
  label: string;
  children: ReactNode;
  keepMounted?: boolean;
  triggerClassName?: string;
  /** Opening moves the focus into the menu, arrows walk it, and a chosen action gives the focus back to the button. */
  keyboard?: boolean;
  /** Shown first, above the card's own actions. */
  onEdit?: () => void;
  editLabel?: string;
  /** Shown last, styled as destructive. */
  onDelete?: () => void;
  deleteLabel?: string;
}) {
  const ui = uiCopy(useOptionalI18n()?.locale);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  useDismissiblePopover({
    open,
    onDismiss: () => setOpen(false),
    triggerRef: root,
    contentRef: menu,
  });

  useEffect(() => {
    if (open && keyboard) menu.current?.querySelector<HTMLElement>(ITEM)?.focus({ preventScroll: true });
  }, [open, keyboard]);

  const walk = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Tab") {
      trigger.current?.focus();
      return setOpen(false);
    }
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>(ITEM)];
    const current = items.indexOf(document.activeElement as HTMLElement);
    const next = { ArrowDown: current + 1, ArrowUp: current - 1, Home: 0, End: -1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    items.at(next % items.length)?.focus();
  };

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const triggerRect = trigger.current?.getBoundingClientRect();
      if (!triggerRect) return;
      const menuWidth = menu.current?.offsetWidth || 224;
      const menuHeight = menu.current?.offsetHeight || 320;
      const gap = 4;
      const left = Math.min(
        Math.max(8, triggerRect.right - menuWidth),
        window.innerWidth - menuWidth - 8,
      );
      const fitsBelow =
        triggerRect.bottom + gap + menuHeight <= window.innerHeight - 8;
      setPosition({
        left,
        top: fitsBelow
          ? triggerRect.bottom + gap
          : Math.max(8, triggerRect.top - menuHeight - gap),
      });
    };
    place();
    window.addEventListener("resize", place);
    const closeOnScroll = () => setOpen(false);
    window.addEventListener("scroll", closeOnScroll, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", closeOnScroll, true);
    };
  }, [open]);

  return (
    <>
      <div ref={root} className="relative">
        <button
          ref={trigger}
          type="button"
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className={`inline-flex h-8 w-8 items-center justify-center rounded-md text-neutral-400 transition hover:bg-neutral-800 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${triggerClassName}`}
        >
          <MoreVertical size={20} />
        </button>
      </div>
      {(open || keepMounted) && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={menu}
              role="menu"
              style={{ top: position.top, left: position.left }}
              className={`${open ? "fixed" : "hidden"} z-[100] w-56 rounded-lg border border-neutral-700 bg-neutral-950 p-1.5 shadow-2xl`}
              onKeyDown={keyboard ? walk : undefined}
              onClick={(event) => {
                if ((event.target as HTMLElement).closest("button,a")) {
                  if (keyboard) trigger.current?.focus();
                  setOpen(false);
                }
              }}
            >
              {onEdit ? (
                <CardMenuAction label={editLabel ?? ui.edit} icon={<Pencil size={16} />} onClick={onEdit} />
              ) : null}
              {children}
              {onDelete ? (
                <CardMenuAction danger label={deleteLabel ?? ui.delete} icon={<Trash2 size={16} />} onClick={onDelete} />
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
