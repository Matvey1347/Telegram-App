"use client";

import { useEffect, useRef, type PointerEvent } from "react";

export function useChatLongPress() {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const start = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(false);
  const cancel = () => {
    clearTimeout(timer.current);
    start.current = null;
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return {
    begin(event: PointerEvent, open: () => void) {
      cancel();
      fired.current = false;
      if (event.pointerType !== "touch" || !event.isPrimary) return;
      start.current = { x: event.clientX, y: event.clientY };
      timer.current = setTimeout(() => { fired.current = true; open(); }, 475);
    },
    move(event: PointerEvent) {
      if (start.current && Math.hypot(event.clientX - start.current.x, event.clientY - start.current.y) > 10) cancel();
    },
    cancel,
    triggered() { return fired.current; },
    consume() {
      const result = fired.current;
      fired.current = false;
      return result;
    },
  };
}
