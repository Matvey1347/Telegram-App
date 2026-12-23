"use client";

import { LoaderCircle } from "lucide-react";
import { useId, useLayoutEffect, useRef, type ComponentProps } from "react";
import { acquireBodyScrollLock } from "@/lib/body-scroll-lock";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useModalViewportHeight } from "../use-modal-viewport-height";
import { floatingMenuStyle } from "../select-shared";

type Props = ComponentProps<typeof import("../modal").Modal> & { anchor?: HTMLElement };

export function Modal({ open, onClose, title, closeLabel, headerAction, leadingHeaderAction, titleIcon,
  children, footer, loading, allowCloseWhileLoading, readOnlyReason, stableHeight, anchor }: Props) {
  const ref = useRef<HTMLDialogElement>(null), id = useId();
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
    dialog.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
    return () => {
      window.removeEventListener("resize", place);
      dialog.close();
      unlock();
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    };
  }, [open, anchor]);
  if (!open) return null;
  return <dialog ref={ref} className="nx-layer" aria-labelledby={id} data-menu={anchor ? true : undefined}
    onCancel={e => { e.preventDefault(); close(); }}
    onKeyDown={e => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.stopPropagation();
      e.preventDefault();
      close();
    }}
    onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <section className="nx-sheet" data-tall={stableHeight} aria-busy={loading}>
      <header className="nx-head">
        {leadingHeaderAction}
        <button type="button" disabled={loading && !allowCloseWhileLoading} onClick={close}>
          {closeLabel ?? i18n?.t("common.cancel") ?? "Cancel"}
        </button>
        <h2 id={id}>{titleIcon}{title}</h2>{headerAction}
      </header>
      <div className="nx-body" inert={loading}>{readOnlyReason}{children}</div>
      {loading && <LoaderCircle aria-hidden className="absolute self-center top-1/2 animate-spin" />}
      {footer && <fieldset className="nx-footer" disabled={loading}>{footer}</fieldset>}
    </section>
  </dialog>;
}
