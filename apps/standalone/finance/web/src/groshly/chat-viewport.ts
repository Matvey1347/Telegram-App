import { useLayoutEffect, type RefObject } from "react";

export function chatViewportGeometry(shellBottom: number, height: number, top: number, baseline: number, layoutHeight: number) {
  return {
    bottom: Math.max(0, shellBottom - top - height),
    keyboard: Math.max(baseline - height, layoutHeight - top - height) > 120,
  };
}

// Position the chat against the visual viewport, even when iOS scrolls that viewport.
export function useChatViewport(main: RefObject<HTMLElement | null>, page: string, setKeyboardOpen: (open: boolean) => void) {
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const shell = main.current?.parentElement;
    let baseline = viewport.height;
    let orientation = window.screen.orientation?.type ?? "";
    const update = () => {
      const currentOrientation = window.screen.orientation?.type ?? "";
      if (currentOrientation !== orientation) {
        orientation = currentOrientation;
        baseline = viewport.height;
      }
      const focused = document.activeElement instanceof HTMLElement &&
        document.activeElement.matches("input, textarea, [contenteditable=true]");
      if (!focused) baseline = Math.max(baseline, viewport.height);
      const offset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      const geometry = chatViewportGeometry(shell?.getBoundingClientRect().bottom ?? window.innerHeight, viewport.height, viewport.offsetTop, baseline, window.innerHeight);
      document.documentElement.style.setProperty("--groshly-kb", `${offset}px`);
      shell?.style.setProperty("--chat-viewport-bottom", `${geometry.bottom}px`);
      shell?.style.setProperty("--chat-safe-bottom", geometry.keyboard ? "0px" : "env(safe-area-inset-bottom, 0px)");
      setKeyboardOpen(geometry.keyboard);
    };
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    window.addEventListener("pageshow", update);
    document.addEventListener("visibilitychange", update);
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", update);
    update();
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      window.removeEventListener("pageshow", update);
      document.removeEventListener("visibilitychange", update);
      document.removeEventListener("focusin", update);
      document.removeEventListener("focusout", update);
      shell?.style.removeProperty("--chat-viewport-bottom");
      shell?.style.removeProperty("--chat-safe-bottom");
    };
  }, [main, page, setKeyboardOpen]);
}
