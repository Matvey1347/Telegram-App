"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Copy, Forward, ChevronDown, Pencil, Reply, Trash2 } from "lucide-react";
import { ActionMenu, ActionMenuItem } from "@/components/ui/action-menu";
import { ActionSubmenu } from "@/components/ui/action-submenu";
import type { ChatCapabilities, ChatMessage, ChatMessageActions } from "./types";
import { useUiText } from "@/i18n/ui-text";

export function MessageActions({ message, capabilities, actions, open, point, onOpenChange, hideTrigger = false }: {
  message: ChatMessage;
  capabilities: ChatCapabilities;
  actions?: ChatMessageActions;
  open?: boolean;
  point?: { x: number; y: number; keyboard?: boolean };
  hideTrigger?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const tx = useUiText();
  const rootRef = useRef<HTMLDivElement>(null);
  const [copyError, setCopyError] = useState(false);
  useLayoutEffect(() => {
    if (!open || point || !rootRef.current) return;
    const rect = rootRef.current.getBoundingClientRect();
    const history = rootRef.current.closest('[aria-label="Message history"]')?.getBoundingClientRect();
    if (history) rootRef.current.dataset.above = String(history.bottom - rect.bottom < 260 && rect.top - history.top > history.bottom - rect.bottom);
  }, [open, point]);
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
      <ActionMenu point={point} hideTrigger={hideTrigger} label={tx("Message actions")}
        triggerClassName="flex size-7 items-center justify-center rounded-md text-neutral-300 hover:bg-neutral-700"
        open={open} onOpenChange={onOpenChange}
        menuClassName={`max-h-[calc(100dvh-1rem)] w-max min-w-52 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-xl border border-neutral-700 bg-neutral-900 p-1.5 shadow-xl ${point ? "" : `absolute ${own ? "right-0" : "left-0"} top-full z-20 group-data-[above=true]/message-menu:bottom-full group-data-[above=true]/message-menu:top-auto`}`}>
        {actionable && allowed.canReact && (actions?.onQuickReact || actions?.onReact) && (
          <div role="group" aria-label={tx("Reactions")} className="mb-1 flex items-center gap-0.5 overflow-x-auto rounded-lg bg-blue-950/40 p-1">
            {actions.onQuickReact && actions.reactionChoices?.slice(0, 7).map((emoji) => (
              <button type="button" key={emoji} aria-label={tx("Reaction {emoji}", { emoji })} className="size-8 shrink-0 rounded-md text-xl hover:bg-white/10 sm:size-9 sm:text-2xl"
                onClick={() => actions.onQuickReact?.(message, emoji)}>{emoji}</button>
            ))}
            {actions.onReact && <button type="button" aria-label={tx("Choose reaction")} aria-haspopup="dialog" title={tx("Choose reaction")}
              className="flex size-8 shrink-0 items-center justify-center rounded-md bg-blue-500/20 text-blue-100 hover:bg-blue-500/35 sm:size-9"
              onClick={(event) => actions.onReact?.(message, {
                bounds: event.currentTarget.getBoundingClientRect(),
                element: rootRef.current?.closest("article") ?? null,
              })}><ChevronDown size={18} aria-hidden /></button>}
          </div>
        )}
        <ActionMenuItem icon={<Copy size={16} aria-hidden />} onClick={() => { void copy(); }}>{tx("Copy text")}</ActionMenuItem>
        {actionable && allowed.canReply && actions?.onReply ? <ActionMenuItem icon={<Reply size={16} aria-hidden />} onClick={() => actions.onReply?.(message)}>{tx("Reply")}</ActionMenuItem> : null}
        {actionable && own && allowed.canEdit && actions?.onEdit ? <ActionMenuItem icon={<Pencil size={16} aria-hidden />} onClick={() => actions.onEdit?.(message)}>{tx("Edit")}</ActionMenuItem> : null}
        {actionable && (own || message.actionCapabilities?.canDelete === true) && allowed.canDelete && actions?.onDelete ? <ActionMenuItem danger icon={<Trash2 size={16} aria-hidden />} onClick={() => actions.onDelete?.(message)}>{tx("Delete")}</ActionMenuItem> : null}
        {actionable && (own || message.actionCapabilities?.canDelete === true) && allowed.canDelete && actions?.onDeleteForMe ? <ActionMenuItem danger icon={<Trash2 size={16} aria-hidden />} onClick={() => actions.onDeleteForMe?.(message)}>{tx("Delete for me")}</ActionMenuItem> : null}
        {actionable && allowed.canForward && actions?.onForward ? actions.forwardRecipients
          ? <ActionSubmenu icon={<Forward size={16} aria-hidden />} label={tx("Forward")} onSelect={() => actions.onForward?.(message)}>
              {(dismiss) => actions.forwardRecipients?.(message, dismiss)}
            </ActionSubmenu>
          : <ActionMenuItem icon={<Forward size={16} aria-hidden />} onClick={() => actions.onForward?.(message)}>{tx("Forward")}</ActionMenuItem>
          : null}
      </ActionMenu>
      {copyError ? <span role="alert" className="block max-w-28 text-[10px] text-rose-300">{tx("Could not copy. Select the text to copy it.")}</span> : null}
    </div>
  );
}
