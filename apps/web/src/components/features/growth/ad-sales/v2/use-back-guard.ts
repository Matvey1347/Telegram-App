import { useEffect, useEffectEvent, useRef } from "react";

const MARK = "nxUnsavedDeal";
const marked = () => Boolean((window.history.state as Record<string, unknown> | null)?.[MARK]);

/**
 * While `active`, the browser's «Back» asks instead of leaving the page. An extra history entry with the
 * same address takes the press, and goes away once there is nothing to protect.
 */
export function useBackGuard(active: boolean, onBack: () => void) {
  const ask = useEffectEvent(onBack);
  const removal = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!active) return;
    window.clearTimeout(removal.current);
    const hold = () => { if (!marked()) window.history.pushState({ ...window.history.state, [MARK]: true }, ""); };
    hold();
    const back = () => {
      if (marked()) return;
      hold();
      ask();
    };
    window.addEventListener("popstate", back);
    return () => {
      window.removeEventListener("popstate", back);
      // Later, so that a guard switched on again at once keeps its entry.
      removal.current = window.setTimeout(() => { if (marked()) window.history.back(); });
    };
  }, [active]);
}
