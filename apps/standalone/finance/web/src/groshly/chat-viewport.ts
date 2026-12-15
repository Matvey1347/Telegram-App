import { useLayoutEffect, type RefObject } from "react";

export const KEYBOARD_MIN = 120;

export type ChatViewportInput = {
  shellBottom: number; height: number; top: number; scale: number;
  innerHeight: number; innerWidth: number; focused: boolean;
};
export type ChatViewportState = { baseline: number; width: number };

// Pure transition: keeps the unfocused baseline in step with the viewport (browser toolbars can shrink it
// without a keyboard), resets it whenever the width changes (rotation, whatever order the events arrive in),
// and never treats pinch zoom as a keyboard.
export function nextChatViewport(state: ChatViewportState, input: ChatViewportInput) {
  const zoomed = input.scale > 1.01;
  let baseline = state.baseline;
  if (input.innerWidth !== state.width) baseline = input.focused ? Math.max(input.innerHeight, input.height) : input.height;
  else if (!input.focused && !zoomed) baseline = input.height;
  const keyboard = !zoomed && input.focused &&
    Math.max(baseline - input.height, input.innerHeight - input.top - input.height) > KEYBOARD_MIN;
  const bottom = zoomed ? 0 : Math.max(0, input.shellBottom - input.top - input.height);
  // Any lift over the layout bottom (keyboard or its accessory row) already sits above the home indicator.
  const safeArea = !keyboard && !(input.focused && bottom > 1);
  return { state: { baseline, width: input.innerWidth }, bottom, keyboard, safeArea };
}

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
