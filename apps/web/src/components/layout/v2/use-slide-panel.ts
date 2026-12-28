"use client";

import { useEffect, useRef } from "react";
import { acquireBodyScrollLock } from "@/lib/body-scroll-lock";

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex="-1"])';

/** Dialog behaviour of a panel that slides over the page: scroll lock, focus trap, Escape, focus return. */
export function useSlidePanel<T extends HTMLElement>(open: boolean, onClose: () => void) {
  const panelRef = useRef<T>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    const previousFocus = document.activeElement as HTMLElement | null;
    const unlockScroll = acquireBodyScrollLock();
    panel?.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      // A native dialog in the top layer owns focus navigation while it is active.
      if (event.defaultPrevented || Array.from(document.querySelectorAll("dialog[open]"))
        .some(dialog => !dialog.contains(panel))) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !panel) return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((item) => !item.closest("[inert]"));
      const first = items[0];
      const last = items[items.length - 1];
      const current = document.activeElement;
      const outside = !panel.contains(current) || current === panel;
      if (event.shiftKey ? outside || current === first : !panel.contains(current) || current === last) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };
    // The menu exists only below the desktop width; rotating a tablet must not leave the page locked.
    const desktop = window.matchMedia?.("(min-width: 1024px)");
    const onResize = () => desktop?.matches && onCloseRef.current();
    document.addEventListener("keydown", onKeyDown);
    desktop?.addEventListener?.("change", onResize);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      desktop?.removeEventListener?.("change", onResize);
      unlockScroll();
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, [open]);

  return panelRef;
}
