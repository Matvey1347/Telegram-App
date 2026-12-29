"use client";

import { useCallback, useRef, useState, type UIEvent } from "react";

const STEP = 8;
/** Hiding resizes the list, which can move it by itself; that echo is not the user scrolling. */
const SETTLE_MS = 250;

/**
 * Telegram-style head: scrolling a list down hides it, scrolling up or reaching
 * the top brings it back. A new `resetKey` (another list) always shows it again.
 */
export function useHideOnScroll(resetKey: string) {
  const [state, setState] = useState({ resetKey, hidden: false });
  const last = useRef({ resetKey, top: 0, hidden: false, changedAt: 0 });
  const onScrollCapture = useCallback((event: UIEvent<HTMLElement>) => {
    if (last.current.resetKey !== resetKey) last.current = { resetKey, top: 0, hidden: false, changedAt: 0 };
    const top = (event.target as HTMLElement).scrollTop;
    const delta = top - last.current.top;
    if (top > 0 && (Math.abs(delta) < STEP || Date.now() - last.current.changedAt < SETTLE_MS)) return;
    const hidden = top > 0 && delta > 0;
    if (hidden !== last.current.hidden) last.current.changedAt = Date.now();
    last.current.top = top;
    last.current.hidden = hidden;
    setState((current) => current.resetKey === resetKey && current.hidden === hidden ? current : { resetKey, hidden });
  }, [resetKey]);
  return { hidden: state.resetKey === resetKey && state.hidden, onScrollCapture };
}
