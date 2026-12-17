"use client";

import { useEffect, type RefObject } from "react";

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
    const update = () => {
      const height = viewport?.height ?? window.innerHeight;
      element.style.setProperty("--modal-vh", `${Math.max(1, Math.round(height))}px`);
    };
    update();
    viewport?.addEventListener("resize", update);
    window.addEventListener("resize", update);
    window.addEventListener("orientationchange", update);
    return () => {
      viewport?.removeEventListener("resize", update);
      window.removeEventListener("resize", update);
      window.removeEventListener("orientationchange", update);
    };
  }, [ref, active]);
}
