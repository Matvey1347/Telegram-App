import { useEffect } from "react";

/** The longest delay a browser timer holds. */
const MAX_DELAY_MS = 2 ** 31 - 1;

/** One timer to the one moment the screen changes by itself, not an interval. Null: nothing to wait for. */
export function useWakeAt(at: number | null, wake: () => void) {
  useEffect(() => {
    if (at === null) return;
    const timer = setTimeout(wake, Math.min(Math.max(0, at - Date.now()) + 50, MAX_DELAY_MS));
    return () => clearTimeout(timer);
  }, [at, wake]);
}
