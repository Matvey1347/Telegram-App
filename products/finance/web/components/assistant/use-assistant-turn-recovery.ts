"use client";

import { useEffect, useRef, useState } from "react";
import type { ConsumerFinanceAssistantTurn } from "@telegram-system/shared";
import { consumerFinanceAssistantApi as api } from "@consumer-finance/web/lib/api/consumer-finance-assistant-api";

export type AssistantTurnPointer = { chatId: string; turnId: string };

export function isAssistantTurnActive(turn: ConsumerFinanceAssistantTurn) {
  return turn.status === "PENDING" || turn.status === "CANCEL_REQUESTED";
}

/**
 * Read the exact accepted turn while its chat is visible. Progress from a
 * connected stream needs no extra requests. A bounded fallback updates a
 * resumed conversation until terminal status or the visit budget expires.
 */
export function useAssistantTurnRecovery(
  botId: string,
  target: AssistantTurnPointer | null,
  onTurn: (turn: ConsumerFinanceAssistantTurn) => void,
) {
  const [unavailable, setUnavailable] = useState(false);
  const onTurnRef = useRef(onTurn);
  useEffect(() => { onTurnRef.current = onTurn; }, [onTurn]);
  const chatId = target?.chatId;
  const turnId = target?.turnId;
  useEffect(() => {
    if (!chatId || !turnId) return;
    setUnavailable(false);
    let remainingReads = 17;
    let active: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let terminal = false;
    const stop = () => {
      active?.abort();
      active = null;
      if (timer) clearTimeout(timer);
      timer = null;
    };
    const visible = () => document.visibilityState !== "hidden" && navigator.onLine;
    const read = async () => {
      if (terminal || !visible() || active) return;
      if (!remainingReads) {
        setUnavailable(true);
        return;
      }
      remainingReads -= 1;
      const request = new AbortController();
      active = request;
      try {
        const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]);
        const turn = await api.turn(botId, chatId, turnId, signal);
        if (request.signal.aborted) return;
        terminal = !isAssistantTurnActive(turn);
        onTurnRef.current(turn);
      } catch {
        if (request.signal.aborted) return;
        // An unavailable status must preserve the stable command ID. The
        // UI can ask for its status again or replay an identical admission.
        terminal = true;
        setUnavailable(true);
      } finally {
        if (active === request) active = null;
      }
      if (!terminal && !request.signal.aborted)
        timer = setTimeout(() => { timer = null; void read(); }, remainingReads > 14 ? 2_000 : 8_000);
    };
    const onVisibility = () => {
      if (!visible()) stop();
      else if (!timer) void read();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onVisibility);
    window.addEventListener("offline", onVisibility);
    void read();
    return () => {
      terminal = true;
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onVisibility);
      window.removeEventListener("offline", onVisibility);
    };
  }, [botId, chatId, turnId]);
  return unavailable;
}
