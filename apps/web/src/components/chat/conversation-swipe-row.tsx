"use client";

import { useEffect, useRef, useState, type PointerEvent, type ReactNode, type MouseEvent } from "react";
import { Archive, ArchiveRestore, ArrowRightLeft, Trash2 } from "lucide-react";
import { SWIPE_BUTTON_WIDTH, dragIntent, swipeOutcome } from "./swipe-gesture";

export type ConversationSwipeActions = {
  archive?: { label: string; restore?: boolean; onTrigger: () => void };
  status?: { label: string; onTrigger: (point: { x: number; y: number }) => void };
  remove?: { label: string; onTrigger: () => void };
};

/** Telegram-style row: drag left for status / archive / delete; a long drag runs archive directly. */
export function ConversationSwipeRow({ height, actions, open, onOpenChange, children }: {
  height: number;
  actions: ConversationSwipeActions;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const count = [actions.archive, actions.status, actions.remove].filter(Boolean).length;
  const panel = count * SWIPE_BUTTON_WIDTH;
  const ref = useRef<HTMLDivElement>(null);
  const gesture = useRef<{ x: number; y: number; base: number; active: boolean; offset: number } | null>(null);
  const suppressClick = useRef(false);
  const [drag, setDrag] = useState<number | null>(null);
  const [leaving, setLeaving] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const width = () => ref.current?.clientWidth || 320;
  const revealed = open || drag !== null || leaving !== null;
  const offset = leaving !== null ? -leaving : drag ?? (open ? -panel : 0);
  const insidePanel = (event: { target: EventTarget }) => (event.target as Element).closest?.("[data-swipe-panel]");

  const down = (event: PointerEvent) => {
    if (!event.isPrimary || (event.pointerType === "mouse" && event.button !== 0) || insidePanel(event)) return;
    const base = open ? -panel : 0;
    gesture.current = { x: event.clientX, y: event.clientY, base, active: false, offset: base };
    // Preserve the original click target while the mouse is still deciding to drag.
    if (event.pointerType === "mouse" && event.target instanceof Element) {
      event.target.setPointerCapture?.(event.pointerId);
    }
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g) return;
    const dx = event.clientX - g.x;
    if (!g.active) {
      const intent = dragIntent(dx, event.clientY - g.y);
      if (!intent) return;
      if (intent === "scroll") {
        gesture.current = null;
        const target = event.target;
        if (event.pointerType === "mouse" && target instanceof Element && target.hasPointerCapture?.(event.pointerId)) {
          target.releasePointerCapture(event.pointerId);
        }
        return;
      }
      g.active = true;
      try { event.currentTarget.setPointerCapture?.(event.pointerId); } catch { /* synthetic pointer */ }
    }
    g.offset = Math.min(0, Math.max(-width(), g.base + dx));
    setDrag(g.offset);
  };
  const up = () => {
    const g = gesture.current;
    gesture.current = null;
    if (!g?.active) return;
    suppressClick.current = true;
    setTimeout(() => { suppressClick.current = false; }, 0);
    const released = g.offset;
    setDrag(null);
    const outcome = swipeOutcome(released, panel, width());
    if (outcome === "full" && actions.archive) {
      setLeaving(width());
      actions.archive.onTrigger();
      // If the archive is refused the row comes back after the slide-out.
      timer.current = setTimeout(() => { setLeaving(null); onOpenChange(false); }, 300);
    } else onOpenChange(outcome !== "close");
  };
  const cancel = () => {
    if (gesture.current?.active) setDrag(null);
    gesture.current = null;
  };
  const clickCapture = (event: MouseEvent) => {
    if (insidePanel(event)) return;
    if (suppressClick.current || open) { event.stopPropagation(); event.preventDefault(); if (!suppressClick.current) onOpenChange(false); }
  };
  const run = (action: () => void) => { onOpenChange(false); action(); };
  const buttonClass = "grid h-full w-16 shrink-0 place-items-center text-white";

  return <div ref={ref} role="presentation" className="relative overflow-hidden" style={{ height }}
    onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel} onDragStart={(event) => event.preventDefault()} onClickCapture={clickCapture}>
    <div data-swipe-panel aria-hidden={!revealed} className="absolute inset-y-0 right-0 flex justify-end overflow-hidden"
      style={{ width: -offset, transition: drag === null ? "width 180ms ease" : "none" }}>
      {actions.archive && <button type="button" tabIndex={revealed ? 0 : -1} aria-label={actions.archive.label}
        className={`${buttonClass} min-w-16 flex-1 bg-blue-600`} onClick={() => run(actions.archive!.onTrigger)}>
        {actions.archive.restore ? <ArchiveRestore size={20} aria-hidden /> : <Archive size={20} aria-hidden />}
      </button>}
      {actions.status && <button type="button" tabIndex={revealed ? 0 : -1} aria-label={actions.status.label} className={`${buttonClass} bg-amber-600`}
        onClick={(event) => { const rect = event.currentTarget.getBoundingClientRect(); run(() => actions.status!.onTrigger({ x: rect.left, y: rect.bottom })); }}>
        <ArrowRightLeft size={20} aria-hidden />
      </button>}
      {actions.remove && <button type="button" tabIndex={revealed ? 0 : -1} aria-label={actions.remove.label} className={`${buttonClass} bg-rose-600`}
        onClick={() => run(actions.remove!.onTrigger)}>
        <Trash2 size={20} aria-hidden />
      </button>}
    </div>
    <div style={{ transform: `translateX(${offset}px)`, touchAction: "pan-y pinch-zoom", transition: drag === null ? "transform 180ms ease" : "none" }}>
      {children}
    </div>
  </div>;
}
