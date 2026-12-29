"use client";

import { LoaderCircle } from "lucide-react";
import { useId, useLayoutEffect, useRef, type ComponentProps, type PointerEvent } from "react";
import { acquireBodyScrollLock } from "@/lib/body-scroll-lock";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useModalViewportHeight } from "../use-modal-viewport-height";
import { FieldLabelScope } from "../field-frame";
import { floatingMenuStyle } from "../select-shared";

type Props = Omit<ComponentProps<typeof import("../modal").Modal>, "size" | "allowOverflow" | "compactTitle">
  & { anchor?: HTMLElement };

export function Modal({ open, onClose, title, closeLabel, headerAction, leadingHeaderAction, titleIcon,
  children, footer, loading, allowCloseWhileLoading, readOnlyReason, stableHeight, anchor }: Props) {
  const ref = useRef<HTMLDialogElement>(null), id = useId();
  const drag = useRef<{ id: number; start: number; last: number; time: number; velocity: number } | null>(null);
  const backdropPress = useRef(false);
  const locked = loading || !!readOnlyReason;
  const i18n = useOptionalI18n();
  const close = () => { if (!loading || allowCloseWhileLoading) onClose(); };
  useModalViewportHeight(ref, open);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!open || !dialog) return;
    const unlock = acquireBodyScrollLock();
    const previous = document.activeElement;
    dialog.showModal();
    const panel = dialog.firstElementChild as HTMLElement;
    const place = () => {
      if (!anchor) return;
      panel.removeAttribute("style");
      if (window.innerWidth < 768) return;
      const { left, top, width, maxHeight, ...style } = floatingMenuStyle(anchor.getBoundingClientRect(), { maxMenuHeight: 360, minMenuWidth: 240 });
      Object.assign(panel.style, style, { left: left + "px", top: top + "px",
        width: width + "px", maxHeight: maxHeight + "px" });
    };
    place();
    window.addEventListener("resize", place);
    const first = dialog.querySelector<HTMLElement>("[data-initial-focus]");
    if (first) first.focus();
    // The browser picks the header's close button, which then looks already chosen; the window itself is the neutral start.
    else if (document.activeElement === panel.querySelector(".nx-head > button")) panel.focus({ preventScroll: true });
    return () => {
      drag.current = null;
      window.removeEventListener("resize", place);
      dialog.close();
      unlock();
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    };
  }, [open, anchor]);
  const finishDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== event.pointerId) return;
    const distance = event.clientY - drag.current.start;
    const velocity = event.timeStamp - drag.current.time < 100 ? drag.current.velocity : 0;
    drag.current = null;
    event.currentTarget.removeAttribute("data-dragging");
    event.currentTarget.parentElement?.style.removeProperty("translate");
    if (event.type === "pointerup" && (distance > 85 || (distance > 30 && velocity > 0.6))) close();
  };
  if (!open) return null;
  return <FieldLabelScope labelled={false}><dialog ref={ref} className="nx-layer" aria-labelledby={id} data-menu={anchor ? true : undefined}
    onCancel={e => {
      if (e.target !== e.currentTarget) return;
      e.preventDefault();
      close();
    }}
    onClose={e => {
      const dialog = e.currentTarget;
      if (e.target !== dialog || dialog.open || !dialog.isConnected) return;
      // Keep the controlled dialog present if the owner vetoes dismissal or asks about a draft.
      dialog.showModal();
      close();
    }}
    onKeyDown={e => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // A window or dropdown portaled beside the sheet closes itself first.
      if (e.currentTarget.querySelector("[data-app-modal]")) return;
      if (!e.currentTarget.firstElementChild?.contains(e.target as Node)) return e.preventDefault();
      e.stopPropagation();
      e.preventDefault();
      close();
    }}
    onPointerDown={e => { backdropPress.current = e.target === e.currentTarget; }}
    onPointerUp={e => { if (e.target !== e.currentTarget) backdropPress.current = false; }}
    onPointerCancel={() => { backdropPress.current = false; }}
    onClick={e => {
      if (backdropPress.current && e.target === e.currentTarget) close();
      backdropPress.current = false;
    }}>
    <section className="nx-sheet outline-none" tabIndex={-1} data-tall={stableHeight} aria-busy={loading}>
      <div className="nx-menu-grab" aria-hidden="true"
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0 || (loading && !allowCloseWhileLoading)) return;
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
        onPointerUp={finishDrag} onPointerCancel={finishDrag} onLostPointerCapture={finishDrag} />
      <header className="nx-head">
        {leadingHeaderAction && <fieldset className="contents" disabled={locked}>{leadingHeaderAction}</fieldset>}
        <button type="button" disabled={loading && !allowCloseWhileLoading} onClick={close}>
          {closeLabel ?? i18n?.t("common.cancel") ?? "Cancel"}
        </button>
        <h2 id={id}>{titleIcon}{title}</h2>
        {headerAction && <fieldset className="contents" disabled={locked}>{headerAction}</fieldset>}
      </header>
      {readOnlyReason && <p role="alert" className="mb-2 text-sm text-amber-300">{readOnlyReason}</p>}
      <div className="nx-body" inert={locked}>{children}</div>
      {loading && <LoaderCircle aria-hidden className="absolute self-center top-1/2 animate-spin" />}
      {footer && <fieldset className="nx-footer" disabled={locked}>{footer}</fieldset>}
    </section>
  </dialog></FieldLabelScope>;
}
