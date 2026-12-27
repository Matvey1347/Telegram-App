import { useEffect } from "react";

/** Tells the deal window that this screen holds something typed which leaving it would lose. */
export function usePending(pending: boolean, onPending?: (pending: boolean) => void) {
  useEffect(() => {
    onPending?.(pending);
    return () => onPending?.(false);
  }, [pending, onPending]);
}
