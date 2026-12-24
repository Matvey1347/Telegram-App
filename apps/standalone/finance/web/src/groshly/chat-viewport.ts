import { useLayoutEffect, type RefObject } from "react";
import { nextChatViewport, type ChatViewportState } from "@telegram-system/shared/chat-viewport";

export { KEYBOARD_MIN, nextChatViewport, type ChatViewportInput, type ChatViewportState } from "@telegram-system/shared/chat-viewport";

// Position the chat against the visual viewport, even when iOS scrolls that viewport.
export function useChatViewport(main: RefObject<HTMLElement | null>, page: string, setKeyboardOpen: (open: boolean) => void) {
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const shell = main.current?.parentElement;
    let state: ChatViewportState = { baseline: viewport.height, width: window.innerWidth };
    const update = () => {
      const focused = document.activeElement instanceof HTMLElement &&
        document.activeElement.matches("input, textarea, [contenteditable=true]");
      const next = nextChatViewport(state, {
        shellBottom: shell?.getBoundingClientRect().bottom ?? window.innerHeight, height: viewport.height,
        top: viewport.offsetTop, scale: viewport.scale ?? 1, innerHeight: window.innerHeight, innerWidth: window.innerWidth, focused,
      });
      state = next.state;
      const offset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      document.documentElement.style.setProperty("--groshly-kb", `${offset}px`);
      shell?.style.setProperty("--chat-viewport-bottom", `${next.bottom}px`);
      shell?.style.setProperty("--chat-safe-bottom", next.safeArea ? "env(safe-area-inset-bottom, 0px)" : "0px");
      setKeyboardOpen(next.keyboard);
    };
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    window.addEventListener("pageshow", update);
    window.addEventListener("orientationchange", update);
    document.addEventListener("visibilitychange", update);
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", update);
    update();
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      window.removeEventListener("pageshow", update);
      window.removeEventListener("orientationchange", update);
      document.removeEventListener("visibilitychange", update);
      document.removeEventListener("focusin", update);
      document.removeEventListener("focusout", update);
      shell?.style.removeProperty("--chat-viewport-bottom");
      shell?.style.removeProperty("--chat-safe-bottom");
    };
  }, [main, page, setKeyboardOpen]);
}
