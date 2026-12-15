import { useEffect, type RefObject } from "react";

export function useFollowChat(transcript: RefObject<HTMLDivElement | null>, follow: RefObject<boolean>, enabled: boolean) {
  useEffect(() => {
    const list = transcript.current;
    const container = list?.parentElement;
    if (!enabled || !list || !container) return;
    const keepVisible = () => {
      if (follow.current) list.scrollTop = list.scrollHeight;
    };
    const focus = (event: FocusEvent) => {
      if (!(event.target instanceof HTMLTextAreaElement)) return;
      follow.current = true;
      keepVisible();
    };
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(keepVisible);
    observer?.observe(list);
    container.addEventListener("focusin", focus);
    return () => {
      observer?.disconnect();
      container.removeEventListener("focusin", focus);
    };
  }, [enabled, follow, transcript]);
}
