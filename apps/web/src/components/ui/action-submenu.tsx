"use client";

import { ChevronRight } from "lucide-react";
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ActionMenuPanel } from "./action-menu";
import { overlayPortalHost } from "./overlay-portal-host";

export function ActionSubmenu({ label, icon, children, open: controlledOpen, onOpenChange, onSelect }: {
  label: string;
  icon: ReactNode;
  children: ReactNode | ((dismiss: () => void) => ReactNode);
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onSelect?: () => void;
}) {
  const menu = useContext(ActionMenuPanel);
  const registerPanel = menu?.registerPanel;
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const [host, setHost] = useState<HTMLElement | null>(null);
  const open = host !== null && (controlledOpen ?? true);
  const focusPanel = useRef(false);
  const closeTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(closeTimer.current), []);

  const cancelClose = () => window.clearTimeout(closeTimer.current);

  const changeOpen = (next: boolean) => {
    cancelClose();
    setHost(next ? overlayPortalHost(trigger.current) : null);
    onOpenChange?.(next);
  };

  useLayoutEffect(() => {
    if (!open || !trigger.current || !panel.current) return;
    const button = trigger.current;
    const popup = panel.current;
    const parent = button.closest('[role="menu"]');
    const position = () => {
      const anchor = button.getBoundingClientRect();
      const menu = parent?.getBoundingClientRect() ?? anchor;
      const { width, height } = popup.getBoundingClientRect();
      const right = menu.right + width <= window.innerWidth - 8;
      const left = right ? menu.right : menu.left - width;
      popup.style.left = `${Math.max(8, Math.min(left, window.innerWidth - width - 8))}px`;
      popup.style.top = `${Math.max(8, Math.min(anchor.top, window.innerHeight - height - 8))}px`;
    };
    position();
    const unregister = registerPanel?.(popup);
    if (focusPanel.current) popup.querySelector<HTMLElement>("button:not([disabled]), input:not([disabled])")?.focus();
    focusPanel.current = false;
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(position);
    observer?.observe(popup);
    window.addEventListener("resize", position);
    return () => {
      unregister?.();
      observer?.disconnect();
      window.removeEventListener("resize", position);
    };
  }, [open, registerPanel]);

  return (
    <div
      onPointerEnter={cancelClose}
      onPointerLeave={() => {
        if (controlledOpen !== undefined || panel.current?.contains(document.activeElement)) return;
        cancelClose();
        closeTimer.current = window.setTimeout(() => changeOpen(false), 180);
      }}
      onBlur={(event) => {
        if (controlledOpen === undefined && !event.currentTarget.contains(event.relatedTarget) && !panel.current?.contains(event.relatedTarget)) changeOpen(false);
      }}
    >
      <button
        ref={trigger}
        type="button"
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onPointerEnter={(event) => { if (controlledOpen === undefined && event.pointerType !== "touch") changeOpen(true); }}
        onClick={(event) => {
          if (onSelect) { onSelect(); return; }
          event.stopPropagation();
          if (controlledOpen !== undefined && open) { changeOpen(false); return; }
          focusPanel.current = !open;
          changeOpen(true);
          if (open) panel.current?.querySelector<HTMLElement>("button:not([disabled]), input:not([disabled])")?.focus();
        }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowRight") return;
          event.preventDefault();
          if (open) panel.current?.querySelector<HTMLElement>("button:not([disabled]), input:not([disabled])")?.focus();
          else { focusPanel.current = true; changeOpen(true); }
        }}
        className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm text-neutral-200 hover:bg-neutral-800 focus-visible:bg-neutral-800"
      >
        {icon}
        <span className="flex-1">{label}</span>
        <ChevronRight size={15} aria-hidden="true" />
      </button>
      {open && host && createPortal(
        <div
          ref={panel}
          id={panelId}
          role="menu"
          aria-label={label}
          onClick={(event) => event.stopPropagation()}
          className="fixed z-[75] max-h-[min(24rem,70dvh)] w-64 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-lg border border-neutral-700 bg-neutral-950 p-1.5 shadow-xl"
        >
          {typeof children === "function" ? children(() => menu?.dismiss()) : children}
        </div>,
        host,
      )}
    </div>
  );
}
