"use client";

import { LoaderCircle } from "lucide-react";
import { createContext, useContext, useId, useImperativeHandle, useLayoutEffect, useRef, type ComponentProps, type RefObject } from "react";
import { acquireBodyScrollLock } from "@/lib/body-scroll-lock";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useModalViewportHeight } from "../use-modal-viewport-height";
import { SheetHandle } from "../sheet-handle";
import { FieldLabelScope } from "../field-frame";
import { floatingMenuStyle } from "../select-shared";

type Props = Omit<ComponentProps<typeof import("../modal").Modal>, "size" | "allowOverflow" | "compactTitle">
  & { anchor?: HTMLElement };

type ContentProps = Omit<Props, "open" | "stableHeight" | "anchor">;
const Frame = createContext<{ id: string; dismiss: RefObject<(() => void) | null> } | null>(null);

export function Modal({ open, stableHeight, anchor, ...content }: Props) {
  return <ModalFrame open={open} stableHeight={stableHeight} anchor={anchor}>
    <ModalContent {...content} />
  </ModalFrame>;
}

/** Keep the top layer and its entrance animation alive while the active content changes. */
export function ModalFrame({ open, stableHeight, anchor, children }: Pick<Props, "open" | "stableHeight" | "anchor" | "children">) {
  const ref = useRef<HTMLDialogElement>(null), id = useId();
  const dismiss = useRef<(() => void) | null>(null);
  const close = () => dismiss.current?.();
  const backdropPress = useRef(false);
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
    if (first) first.focus({ preventScroll: true });
    // The browser picks the header's close button, which then looks already chosen; the window itself is the neutral start.
    else if (document.activeElement === panel.querySelector(".nx-head > button")) panel.focus({ preventScroll: true });
    return () => {
      backdropPress.current = false;
      window.removeEventListener("resize", place);
      dialog.close();
      unlock();
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    };
  }, [open, anchor]);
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
    <section className="nx-sheet outline-none" tabIndex={-1} data-tall={stableHeight}>
      <Frame.Provider value={{ id, dismiss }}>
        <SheetHandle onDismiss={close} disabled={() => !dismiss.current} />
        {children}
      </Frame.Provider>
    </section>
  </dialog></FieldLabelScope>;
}

export function ModalContent({ onClose, title, closeLabel, headerAction, leadingHeaderAction, titleIcon,
  children, footer, loading, allowCloseWhileLoading, readOnlyReason }: ContentProps) {
  const frame = useContext(Frame);
  const i18n = useOptionalI18n();
  const locked = loading || !!readOnlyReason;
  const disabled = loading && !allowCloseWhileLoading;
  useImperativeHandle(disabled ? null : frame?.dismiss, () => onClose, [onClose]);
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // Content arriving after showModal still gets its requested starting focus.
    const node = body.current;
    if (node?.closest("dialog[open]")) node.querySelector<HTMLElement>("[data-initial-focus]")?.focus({ preventScroll: true });
  }, []);
  if (!frame) throw new Error("ModalContent requires a ModalFrame");
  return <>
      <header className="nx-head">
        {leadingHeaderAction && <fieldset className="contents" disabled={locked}>{leadingHeaderAction}</fieldset>}
        <button type="button" disabled={disabled} onClick={() => onClose()}>
          {closeLabel ?? i18n?.t("common.cancel") ?? "Cancel"}
        </button>
        <h2 id={frame.id}>{titleIcon}{title}</h2>
        {headerAction && <fieldset className="contents" disabled={locked}>{headerAction}</fieldset>}
      </header>
      {readOnlyReason && <p role="alert" className="mb-2 text-sm text-amber-300">{readOnlyReason}</p>}
      <div ref={body} className="nx-body" aria-busy={loading} inert={locked}>{children}</div>
      {loading && <LoaderCircle aria-hidden className="absolute self-center top-1/2 animate-spin" />}
      {footer && <fieldset className="nx-footer" disabled={locked}>{footer}</fieldset>}
  </>;
}
