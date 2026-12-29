"use client";

import { useRef, type PointerEvent } from "react";

export function SheetHandle({ onDismiss, disabled }: { onDismiss: () => void; disabled: () => boolean }) {
  const drag = useRef<{ id: number; start: number; last: number; time: number; velocity: number } | null>(null);
  const finishDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== event.pointerId) return;
    const distance = event.clientY - drag.current.start;
    const velocity = event.timeStamp - drag.current.time < 100 ? drag.current.velocity : 0;
    drag.current = null;
    event.currentTarget.removeAttribute("data-dragging");
    event.currentTarget.parentElement?.style.removeProperty("translate");
    if (event.type === "pointerup" && (distance > 85 || (distance > 30 && velocity > 0.6))) onDismiss();
  };
  return <div className="nx-menu-grab hidden" aria-hidden="true"
    onPointerDown={event => {
      if (drag.current || !event.isPrimary || event.button !== 0 || disabled()) return;
      drag.current = { id: event.pointerId, start: event.clientY, last: event.clientY, time: event.timeStamp, velocity: 0 };
      event.currentTarget.setPointerCapture(event.pointerId);
      event.currentTarget.setAttribute("data-dragging", "");
    }}
    onPointerMove={event => {
      if (drag.current?.id !== event.pointerId) return;
      const now = event.timeStamp;
      drag.current.velocity = (event.clientY - drag.current.last) / Math.max(1, now - drag.current.time);
      drag.current.last = event.clientY;
      drag.current.time = now;
      const distance = Math.max(0, event.clientY - drag.current.start);
      event.currentTarget.parentElement?.style.setProperty("translate", `0 ${distance}px`);
    }}
    onPointerUp={finishDrag} onPointerCancel={finishDrag} onLostPointerCapture={finishDrag} />;
}
