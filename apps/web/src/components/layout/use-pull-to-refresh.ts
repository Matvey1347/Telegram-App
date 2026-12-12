"use client";

import { useEffect, useRef, useState } from "react";

/** Damped pull distance (px) after which releasing refreshes. */
export const PULL_REFRESH_THRESHOLD = 40;
const MAX_PULL = 120;
const MOBILE_QUERY = "(max-width: 1023px)";
/** Overlays and widgets that own vertical drags; pulling inside them never refreshes. */
const IGNORED_TARGETS = '[role="listbox"],[role="dialog"],[role="menu"],[data-no-pull-refresh]';

const isMobileViewport = () => window.matchMedia?.(MOBILE_QUERY).matches ?? true;

function startsInsideBlockedArea(target: EventTarget | null) {
  const element = target instanceof Element ? target : null;
  if (element?.closest(IGNORED_TARGETS)) return true;
  for (let node = element as HTMLElement | null; node && node !== document.body; node = node.parentElement) {
    if (node.scrollTop > 0) return true;
  }
  return false;
}

/**
 * Touch pull-down at the top of the mobile page triggers `onRefresh`, like in
 * native finance apps. Disabled on desktop widths, while a modal/menu locks
 * body scroll, inside overlays/scrolled containers and for horizontal drags.
 * The browser's own pull-to-refresh is suppressed so it cannot double-fire.
 */
export function usePullToRefresh({
  onRefresh,
  refreshing,
}: {
  onRefresh: () => void;
  refreshing: boolean;
}) {
  const [distance, setDistance] = useState(0);
  const start = useRef<{ x: number; y: number } | null>(null);
  const pulled = useRef(0);
  const latest = useRef({ onRefresh, refreshing });
  useEffect(() => {
    latest.current = { onRefresh, refreshing };
  });

  useEffect(() => {
    const root = document.documentElement;
    const previousOverscroll = root.style.overscrollBehaviorY;
    if (isMobileViewport()) root.style.overscrollBehaviorY = "none";
    const reset = () => {
      start.current = null;
      pulled.current = 0;
      setDistance(0);
    };
    const onStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (
        !touch ||
        event.touches.length !== 1 ||
        !isMobileViewport() ||
        document.body.style.overflow === "hidden" ||
        latest.current.refreshing ||
        window.scrollY > 0 ||
        startsInsideBlockedArea(event.target)
      ) {
        start.current = null;
        return;
      }
      start.current = { x: touch.clientX, y: touch.clientY };
    };
    const onMove = (event: TouchEvent) => {
      const origin = start.current;
      if (!origin) return;
      const dx = event.touches[0].clientX - origin.x;
      const dy = event.touches[0].clientY - origin.y;
      if (dy <= 0 || Math.abs(dx) > dy || window.scrollY > 0) {
        if (pulled.current || Math.abs(dx) > Math.abs(dy)) reset();
        return;
      }
      pulled.current = Math.min(MAX_PULL, dy * 0.5);
      setDistance(pulled.current);
    };
    const onEnd = () => {
      const shouldRefresh = pulled.current >= PULL_REFRESH_THRESHOLD;
      reset();
      if (shouldRefresh && !latest.current.refreshing) latest.current.onRefresh();
    };
    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: true });
    window.addEventListener("touchend", onEnd);
    window.addEventListener("touchcancel", reset);
    return () => {
      root.style.overscrollBehaviorY = previousOverscroll;
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
      window.removeEventListener("touchcancel", reset);
    };
  }, []);

  return { distance, ready: distance >= PULL_REFRESH_THRESHOLD };
}
