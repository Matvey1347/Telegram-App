"use client";

import { useCallback, useEffect, useState } from "react";
import { hapticTick } from "@/lib/haptics";

const fresh = (resetKey: string) => ({ resetKey, active: false, ids: new Set<string>() });

/**
 * Telegram-style edit mode for the chat list. A different `resetKey` (workspace,
 * filters, search) clears the mode and the selection for good, so returning to an
 * earlier key never restores it. Escape also leaves the mode.
 */
export function useCrmChatSelection(resetKey: string) {
  const [state, setState] = useState(() => fresh(resetKey));
  let live = state;
  if (state.resetKey !== resetKey) {
    live = fresh(resetKey);
    setState(live);
  }
  const exit = useCallback(() => setState(fresh(resetKey)), [resetKey]);
  const toggle = useCallback((id: string) => setState((current) => {
    const ids = new Set(current.resetKey === resetKey ? current.ids : []);
    if (!ids.delete(id)) ids.add(id);
    return { resetKey, active: true, ids };
  }), [resetKey]);
  const longPress = useCallback((id: string) => {
    hapticTick();
    setState({ resetKey, active: true, ids: new Set([id]) });
  }, [resetKey]);
  const enter = useCallback(() => setState({ resetKey, active: true, ids: new Set() }), [resetKey]);
  const active = live.active;
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") exit(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, exit]);
  return { active, ids: live.ids, enter, exit, toggle, longPress };
}
