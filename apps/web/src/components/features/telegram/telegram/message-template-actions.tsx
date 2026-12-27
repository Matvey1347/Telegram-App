"use client";

import { useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Copy, Pencil, Send, Trash2 } from "lucide-react";
import { useDismissiblePopover } from "@/hooks/use-dismissible-popover";
import { useMessageTemplateText } from "./use-message-template-text";

/** The "⋯" menu of a saved template; the caller draws its button. */
export function MessageTemplateActions({
  name,
  triggerClassName,
  triggerIcon,
  open,
  onOpenChange,
  sending,
  deleting,
  onSend,
  onEdit,
  onDuplicate,
  onDelete,
}: {
  /** The template in the labels for screen readers. */
  name: string;
  triggerClassName: string;
  triggerIcon: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sending: boolean;
  deleting: boolean;
  onSend: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const { say } = useMessageTemplateText();
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useDismissiblePopover({
    open,
    onDismiss: () => onOpenChange(false),
    triggerRef,
    contentRef: menuRef,
  });
  const toggle = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const menuWidth = 176;
      const menuHeight = 184;
      const viewportPadding = 8;
      setPosition({
        // The menu lives in document.body, rather than inside the modal, so it
        // cannot be cropped by a modal/card overflow boundary.  Its top edge is
        // calculated directly above the trigger — no translate transform whose
        // containing block can change with the modal layout.
        top: Math.max(viewportPadding, rect.top - menuHeight - viewportPadding),
        left: Math.max(
          viewportPadding,
          Math.min(
            window.innerWidth - menuWidth - viewportPadding,
            rect.right - menuWidth,
          ),
        ),
      });
    }
    onOpenChange(!open);
  };
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={say("messageTemplates.actions.menu", { name })}
        aria-expanded={open}
        onClick={toggle}
        className={triggerClassName}
      >
        {triggerIcon}
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            className="fixed z-[300] w-44 space-y-1 rounded-lg border border-neutral-700 bg-neutral-900 p-1 shadow-xl"
            style={position}
          >
            <button
              type="button"
              role="menuitem"
              aria-label={say("messageTemplates.actions.send", { name })}
              className="flex w-full items-center gap-2 rounded px-2 py-2 text-sm hover:bg-neutral-800"
              disabled={sending}
              onClick={() => {
                onOpenChange(false);
                onSend();
              }}
            >
              <Send size={16} /> {say("messageTemplates.actions.sendShort")}
            </button>
            <button
              type="button"
              role="menuitem"
              aria-label={say("messageTemplates.actions.edit", { name })}
              className="flex w-full items-center gap-2 rounded px-2 py-2 text-sm hover:bg-neutral-800"
              onClick={() => {
                onOpenChange(false);
                onEdit();
              }}
            >
              <Pencil size={16} /> {say("messageTemplates.actions.editShort")}
            </button>
            <button
              type="button"
              role="menuitem"
              aria-label={say("messageTemplates.actions.duplicate", { name })}
              className="flex w-full items-center gap-2 rounded px-2 py-2 text-sm hover:bg-neutral-800"
              onClick={() => {
                onOpenChange(false);
                onDuplicate();
              }}
            >
              <Copy size={16} />{" "}
              {say("messageTemplates.actions.duplicateShort")}
            </button>
            <button
              type="button"
              role="menuitem"
              aria-label={say("messageTemplates.actions.delete", { name })}
              className="flex w-full items-center gap-2 rounded px-2 py-2 text-sm text-rose-300 hover:bg-rose-950"
              disabled={deleting}
              onClick={() => {
                onOpenChange(false);
                onDelete();
              }}
            >
              <Trash2 size={16} /> {say("messageTemplates.actions.deleteShort")}
            </button>
          </div>,
          document.body,
        )}
    </>
  );
}
