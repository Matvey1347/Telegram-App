"use client";

import { useLayoutEffect, useRef } from "react";
import { nextChatViewport, type ChatViewportState } from "@telegram-system/shared/chat-viewport";

const isField = (element: Element | null) =>
  element instanceof HTMLElement && element.matches("input, textarea, [contenteditable=true]");

/** Responds to the mobile visual viewport, including the on-screen keyboard (shared chat layer, same as Groshly AI chat). */
export function useInboxViewport(selected: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const viewport = window.visualViewport;
    const previousOverflow = document.body.style.overflow;
    let state: ChatViewportState = { baseline: viewport?.height ?? window.innerHeight, width: window.innerWidth };
    const update = () => {
      const fullscreen = selected && window.innerWidth <= 1023;
      const top = fullscreen ? viewport?.offsetTop ?? 0 : element.getBoundingClientRect().top;
      const footer = element.parentElement?.querySelector<HTMLElement>("[data-crm-inbox-navigation]");
      const footerRect = footer?.getBoundingClientRect();
      const visualBottom = viewport ? viewport.height + viewport.offsetTop : window.innerHeight;
      // Only reserve a footer that actually intersects the visible viewport. A keyboard
      // can cover the fixed navigation while its layout height remains unchanged.
      const bottom = fullscreen ? 0 : footerRect?.height ? Math.max(0, visualBottom - footerRect.top) : 16;
      const available = fullscreen ? viewport?.height ?? window.innerHeight : visualBottom - top - bottom;
      element.style.setProperty("--inbox-height", `${Math.max(1, available)}px`);
      element.style.setProperty("--inbox-top", `${top}px`);
      document.body.style.overflow = fullscreen ? "hidden" : previousOverflow;
      // The home-indicator inset belongs under the composer only when nothing (keyboard, accessory row) lifts it.
      let safeArea = true;
      if (fullscreen && viewport) {
        const next = nextChatViewport(state, {
          shellBottom: window.innerHeight, height: viewport.height, top: viewport.offsetTop, scale: viewport.scale ?? 1,
          innerHeight: window.innerHeight, innerWidth: window.innerWidth, focused: isField(document.activeElement),
        });
        state = next.state;
        safeArea = next.safeArea;
      }
      element.style.setProperty("--chat-safe-bottom", safeArea ? "env(safe-area-inset-bottom, 0px)" : "0px");
    };
    update();
    const events: [EventTarget | undefined | null, string][] = [
      [window, "resize"], [window, "orientationchange"], [window, "pageshow"], [viewport, "resize"], [viewport, "scroll"],
      [document, "visibilitychange"], [document, "focusin"], [document, "focusout"],
    ];
    for (const [target, name] of events) target?.addEventListener(name, update);
    return () => {
      for (const [target, name] of events) target?.removeEventListener(name, update);
      element.style.removeProperty("--chat-safe-bottom");
      document.body.style.overflow = previousOverflow;
    };
  }, [selected]);
  return ref;
}
