"use client";

import { useCallback, useEffect, useState } from "react";
import { hapticTick } from "@/lib/haptics";

/**
 * Telegram-style edit mode for the chat list. `resetKey` (filters, search,
 * workspace) leaves the mode, as does Escape.
 */
export function useCrmChatSelection(resetKey: string) {
  const [state, setState] = useState({ resetKey, active: false, ids: new Set<string>() });
  const live = state.resetKey === resetKey ? state : { resetKey, active: false, ids: new Set<string>() };
  const exit = useCallback(() => setState({ resetKey, active: false, ids: new Set() }), [resetKey]);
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
