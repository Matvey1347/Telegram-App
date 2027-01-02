"use client";

import { useEffect, type RefObject } from "react";

const isField = (element: Element | null): element is HTMLElement =>
  element instanceof HTMLElement && element.matches("input, textarea, select, [contenteditable]:not([contenteditable=false])");

/**
 * Publishes the real visible height (visualViewport, so the iOS keyboard and the
 * Telegram Mini App chrome are accounted for) as `--modal-vh` on the overlay.
 * Without the visual viewport the CSS falls back to 100dvh.
 */
export function useModalViewportHeight(ref: RefObject<HTMLElement | null>, active: boolean) {
  useEffect(() => {
    const element = ref.current;
    if (!active || !element) return;
    const viewport = window.visualViewport;
    // Without the visual viewport the CSS fallback (100dvh, top 0) stays in charge.
    if (!viewport) return;
    let pageTop = window.scrollY;
    let height = viewport.height;
    // To reveal a field, iOS Safari scrolls the page under the sheet even when it is locked. It then reports the
    // visible height without the toolbar the keyboard has already hidden, and the sheet ends far above the keyboard.
    const holdPage = () => {
      if ((viewport.scale ?? 1) > 1.01) return;
      if (!isField(document.activeElement)) pageTop = window.scrollY;
      else if (Math.abs(window.scrollY - pageTop) > 1) window.scrollTo(window.scrollX, pageTop);
    };
    const update = () => {
      holdPage();
      element.style.setProperty("--modal-vh", `${Math.max(1, Math.round(viewport.height))}px`);
      element.style.setProperty("--modal-top", `${Math.round(viewport.offsetTop ?? 0)}px`);
      const shrunk = viewport.height < height;
      height = viewport.height;
      // The sheet has just become shorter: scroll the field into what is left of it.
      const field = document.activeElement;
      if (shrunk && isField(field) && element.contains(field)) field.scrollIntoView?.({ block: "nearest" });
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    window.addEventListener("scroll", holdPage);
    window.addEventListener("resize", update);
    window.addEventListener("orientationchange", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      window.removeEventListener("scroll", holdPage);
      window.removeEventListener("resize", update);
      window.removeEventListener("orientationchange", update);
    };
  }, [ref, active]);
}
