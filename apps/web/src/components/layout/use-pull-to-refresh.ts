"use client";

import { useEffect, useRef, useState } from "react";

/** Damped pull distance (px) after which releasing refreshes. */
export const PULL_REFRESH_THRESHOLD = 40;
const MAX_PULL = 120;

function insideScrolledContainer(target: EventTarget | null) {
  for (let node = target as HTMLElement | null; node && node !== document.body; node = node.parentElement) {
    if (node.scrollTop > 0) return true;
  }
  return false;
}

/**
 * Touch pull-down at the top of the page triggers `onRefresh`, like in native
 * finance apps. Ignored while a modal/menu locks body scroll or while the
 * gesture starts inside an already scrolled container.
 */
export function usePullToRefresh({
  onRefresh,
  refreshing,
}: {
  onRefresh: () => void;
  refreshing: boolean;
}) {
  const [distance, setDistance] = useState(0);
  const start = useRef<number | null>(null);
  const pulled = useRef(0);
  const latest = useRef({ onRefresh, refreshing });
  useEffect(() => {
    latest.current = { onRefresh, refreshing };
  });

  useEffect(() => {
    const reset = () => {
      start.current = null;
      pulled.current = 0;
      setDistance(0);
    };
    const onStart = (event: TouchEvent) => {
      const locked = document.body.style.overflow === "hidden";
      if (
        event.touches.length !== 1 ||
        locked ||
        latest.current.refreshing ||
        window.scrollY > 0 ||
        insideScrolledContainer(event.target)
      ) {
        start.current = null;
        return;
      }
      start.current = event.touches[0].clientY;
    };
    const onMove = (event: TouchEvent) => {
      if (start.current === null) return;
      const delta = event.touches[0].clientY - start.current;
      if (delta <= 0 || window.scrollY > 0) {
        if (pulled.current) reset();
        return;
      }
      pulled.current = Math.min(MAX_PULL, delta * 0.5);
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
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
      window.removeEventListener("touchcancel", reset);
    };
  }, []);

  return { distance, ready: distance >= PULL_REFRESH_THRESHOLD };
}
