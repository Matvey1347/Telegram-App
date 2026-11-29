"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Copy, Forward, SmilePlus, Pencil, Reply, Trash2 } from "lucide-react";
import { ActionMenu, ActionMenuItem } from "@/components/ui/action-menu";
import { ActionSubmenu } from "@/components/ui/action-submenu";
import type { ChatCapabilities, ChatMessage, ChatMessageActions } from "./types";

export function MessageActions({ message, capabilities, actions, open, onOpenChange, hideTrigger = false }: {
  message: ChatMessage;
  capabilities: ChatCapabilities;
  actions?: ChatMessageActions;
  open?: boolean;
  hideTrigger?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [copyError, setCopyError] = useState(false);
  useLayoutEffect(() => {
    if (!open || !rootRef.current) return;
    const rect = rootRef.current.getBoundingClientRect();
    const history = rootRef.current.closest('[aria-label="Message history"]')?.getBoundingClientRect();
    if (history) rootRef.current.dataset.above = String(history.bottom - rect.bottom < 260 && rect.top - history.top > history.bottom - rect.bottom);
  }, [open]);
  const own = message.direction === "outgoing";
  const actionable = !message.deleted && message.status !== "sending" && message.status !== "failed";
  const allowed = Object.fromEntries(Object.entries(capabilities).map(([key, enabled]) => [key, enabled && message.actionCapabilities?.[key as keyof NonNullable<ChatMessage["actionCapabilities"]>] !== false])) as ChatCapabilities;
  const copy = async () => {
    try {
      if (actions?.onCopy) await actions.onCopy(message);
      else await navigator.clipboard.writeText(message.text);
      setCopyError(false);
    } catch { setCopyError(true); }
  };
  if (message.deleted) return null;
  return (
    <div ref={rootRef} className="group/message-menu shrink-0">
      <ActionMenu hideTrigger={hideTrigger} label="Message actions" triggerClassName="flex size-7 items-center justify-center rounded-md text-neutral-300 hover:bg-neutral-700" open={open} onOpenChange={onOpenChange} menuClassName={`absolute ${own ? "right-0" : "left-0"} top-full group-data-[above=true]/message-menu:bottom-full group-data-[above=true]/message-menu:top-auto z-20 max-h-[min(18rem,calc(100dvh-5rem))] w-52 max-w-[calc(100vw-3rem)] overflow-y-auto rounded-lg border border-neutral-700 bg-neutral-950 p-1.5 shadow-xl [&_button]:min-h-10`}>
        {actionable && allowed.canReact && (actions?.onQuickReact || actions?.onReact) && (
          <div role="group" aria-label="Реакции" className="mb-1 flex gap-0.5 overflow-x-auto border-b border-neutral-800 pb-1">
            {actions.reactionChoices?.slice(0, 5).map((emoji) => (
              <button type="button" key={emoji} aria-label={`Реакция ${emoji}`} className="!min-h-0 size-7 shrink-0 rounded-md bg-neutral-900 hover:bg-neutral-800"
                onClick={() => actions.onQuickReact?.(message, emoji)}>{emoji}</button>
            ))}
            {actions.onReact && <button type="button" aria-label="Choose reaction" title="Choose reaction"
              className="!min-h-0 flex size-7 shrink-0 items-center justify-center rounded-md bg-neutral-900 text-blue-300 hover:bg-neutral-800"
              onClick={() => actions.onReact?.(message)}><SmilePlus size={16} aria-hidden /></button>}
          </div>
        )}
        <ActionMenuItem icon={<Copy size={16} aria-hidden />} onClick={() => { void copy(); }}>Copy text</ActionMenuItem>
        {actionable && allowed.canReply && actions?.onReply ? <ActionMenuItem icon={<Reply size={16} aria-hidden />} onClick={() => actions.onReply?.(message)}>Reply</ActionMenuItem> : null}
        {actionable && own && allowed.canEdit && actions?.onEdit ? <ActionMenuItem icon={<Pencil size={16} aria-hidden />} onClick={() => actions.onEdit?.(message)}>Edit</ActionMenuItem> : null}
        {actionable && (own || message.actionCapabilities?.canDelete === true) && allowed.canDelete && actions?.onDelete ? <ActionMenuItem danger icon={<Trash2 size={16} aria-hidden />} onClick={() => actions.onDelete?.(message)}>Delete</ActionMenuItem> : null}
        {actionable && allowed.canForward && actions?.onForward ? actions.forwardRecipients
          ? <ActionSubmenu icon={<Forward size={16} aria-hidden />} label="Forward" onSelect={() => actions.onForward?.(message)}>
              {(dismiss) => actions.forwardRecipients?.(message, dismiss)}
            </ActionSubmenu>
          : <ActionMenuItem icon={<Forward size={16} aria-hidden />} onClick={() => actions.onForward?.(message)}>Forward</ActionMenuItem>
          : null}
      </ActionMenu>
      {copyError ? <span role="alert" className="block max-w-28 text-[10px] text-rose-300">Could not copy. Select the text to copy it.</span> : null}
    </div>
  );
}
