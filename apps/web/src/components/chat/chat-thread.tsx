"use client";

import { Fragment, useMemo, useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { LoaderCircle, RotateCcw } from "lucide-react";
import { Button, ErrorState } from "@/components/ui/primitives";
import colors from "./telegram-chat-colors.module.css";
import { MessageBubble } from "./message-bubble";
import type { ChatCapabilities, ChatMessage, ChatMessageActions } from "./types";
import { useOlderOnScroll } from "./use-older-on-scroll";
import { useUiLocale, useUiText } from "@/i18n/ui-text";

function defaultDayLabel(day: Date, locale?: string) {
  return day.toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" });
}

const olderChip = "pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-neutral-700 bg-neutral-900 px-3 py-1 text-xs text-neutral-300 shadow-md";

/** Button brings page colours; on the chat wallpaper the chat theme wins. */
const themedOlder = "!bg-[color:var(--chat-chrome-bg)] !text-[color:var(--chat-icon)] hover:!bg-[color:var(--chat-icon-hover)]";

export function ChatThread({
  header,
  historyOverlay,
  composer,
  messages,
  contextMenuOnly = false,
  formatDayLabel: formatDayLabelProp,
  presentation,
  capabilities,
  actions,
  loading = false,
  error = false,
  onRetry,
  retryMessage,
  onLoadOlder,
  hasOlder = false,
  loadingOlder = false,
  olderOnScroll,
  emptyText: emptyTextProp,
  threadId,
  onNearBottomChange,
}: {
  header?: ReactNode;
  historyOverlay?: ReactNode;
  composer?: ReactNode;
  messages: ChatMessage[];
  contextMenuOnly?: boolean;
  formatDayLabel?: (day: Date) => string;
  presentation?: ChatMessage["presentation"];
  capabilities: ChatCapabilities;
  actions?: ChatMessageActions;
  loading?: boolean;
  error?: boolean;
  onRetry?: () => void;
  retryMessage?: (message: ChatMessage) => void;
  onLoadOlder?: () => void;
  hasOlder?: boolean;
  loadingOlder?: boolean;
  /** Older messages load as the reader scrolls up, instead of the button above the thread. */
  olderOnScroll?: { pending: boolean; failed: boolean; label: string; loadingLabel: string; failedLabel: string; retryLabel: string };
  emptyText?: string;
  threadId?: string;
  onNearBottomChange?: (nearBottom: boolean, visibleMessageIds: string[]) => void;
}) {
  const tx = useUiText();
  const uiLocale = useUiLocale();
  const formatDayLabel = formatDayLabelProp ?? ((day: Date) => defaultDayLabel(day, uiLocale));
  const emptyText = emptyTextProp ?? tx("No messages yet.");
  const scrollRef = useRef<HTMLDivElement>(null);
  const [activeActionsId, setActiveActionsId] = useState<string | null>(null);
  const nearBottomRef = useRef(true);
  const reportedNearBottomRef = useRef<string | undefined>(undefined);
  const older = useOlderOnScroll({ enabled: Boolean(olderOnScroll && onLoadOlder), element: scrollRef, nearBottom: nearBottomRef, hasOlder,
    busy: loadingOlder, failed: Boolean(olderOnScroll?.failed), onLoad: onLoadOlder, messages, threadId });
  const { addedAbove, release: releaseScroll } = older;
  const askOlder = () => {
    // The pressed button gives way to the loader, so the keyboard stays in the thread.
    scrollRef.current?.focus({ preventScroll: true });
    onLoadOlder?.();
  };
  const automatic = Boolean(olderOnScroll);
  const reportNearBottom = useCallback((nearBottom: boolean, element: HTMLDivElement | null) => {
    nearBottomRef.current = nearBottom;
    if (!onNearBottomChange) return;
    const visible: string[] = [];
    if (nearBottom && element) {
      const viewport = element.getBoundingClientRect();
      const left = Math.max(0, viewport.left);
      const right = Math.min(window.innerWidth, viewport.right);
      const top = Math.max(0, viewport.top);
      const bottom = Math.min(window.innerHeight, viewport.bottom);
      if (right > left && bottom > top) {
        const nodes = element.querySelectorAll<HTMLElement>("[data-message-id]");
        for (let index = nodes.length - 1; index >= 0; index--) {
          const node = nodes[index];
          const bubble = node.querySelector<HTMLElement>("article") ?? node;
          const bounds = bubble.getBoundingClientRect();
          if (visible.length && bounds.bottom <= top) break;
          const bubbleLeft = Math.max(left, bounds.left);
          const bubbleRight = Math.min(right, bounds.right);
          const bubbleTop = Math.max(top, bounds.top);
          const bubbleBottom = Math.min(bottom, bounds.bottom);
          if (bubbleRight <= bubbleLeft || bubbleBottom <= bubbleTop) continue;
          const hit = typeof document.elementFromPoint === "function"
            ? document.elementFromPoint((bubbleLeft + bubbleRight) / 2, (bubbleTop + bubbleBottom) / 2)
            : bubble;
          if (hit && (hit === bubble || bubble.contains(hit)) && node.dataset.messageId)
            visible.push(node.dataset.messageId);
        }
      }
    }
    const signature = JSON.stringify([nearBottom, visible]);
    if (reportedNearBottomRef.current === signature) return;
    reportedNearBottomRef.current = signature;
    onNearBottomChange(nearBottom, visible);
  }, [onNearBottomChange]);
  useLayoutEffect(() => {
    const history = scrollRef.current;
    if (!history || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (nearBottomRef.current) history.scrollTop = history.scrollHeight;
    });
    observer.observe(history);
    return () => observer.disconnect();
  }, []);
  const previousRef = useRef({ threadId, firstId: "", lastId: "", height: 0 });
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element || !messages.length) { reportNearBottom(false, element); return; }
    const previous = previousRef.current;
    const firstId = messages[0].id;
    const last = messages[messages.length - 1];
    const changedThread = previous.threadId !== threadId;
    if (changedThread || !previous.lastId || (previous.lastId !== last.id && (nearBottomRef.current || last.direction === "outgoing"))) {
      element.scrollTop = element.scrollHeight;
    } else if (previous.firstId !== firstId && (automatic || previous.lastId === last.id)) {
      element.scrollTop += automatic ? addedAbove() : Math.max(0, element.scrollHeight - previous.height);
    }
    previousRef.current = { threadId, firstId, lastId: last.id, height: element.scrollHeight };
    reportNearBottom(element.scrollHeight - element.scrollTop - element.clientHeight < 80, element);
  }, [messages, threadId, reportNearBottom, automatic, addedAbove]);

  const groups = useMemo(() => {
    const result: ChatMessage[][] = [];
    for (const message of messages) {
      const group = result.at(-1);
      const previous = group?.at(-1);
      if (group && message.albumId && previous?.albumId === message.albumId && previous.direction === message.direction) {
        group.push(message);
      } else {
        result.push([message]);
      }
    }
    return result;
  }, [messages]);

  return (
    <div className={`flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${presentation === "telegram" ? colors.thread : ""}`}>
      {header ? <header className={`shrink-0 border-b px-3 py-2 md:px-4 ${presentation === "telegram" ? colors.chrome : "border-neutral-800 bg-neutral-900/95"}`}>{header}</header> : null}
      <div className={`relative flex min-h-0 flex-1 flex-col ${presentation === "telegram" ? colors.wallpaper : ""}`}>
      {historyOverlay ? <div className="pointer-events-none absolute inset-x-0 top-2 z-10 flex justify-center px-3">{historyOverlay}</div> : null}
      {olderOnScroll && hasOlder ? <div className="pointer-events-none absolute inset-x-0 top-2 z-10 flex justify-center px-3">
        {olderOnScroll.pending ? <span role="status" className={olderChip}><LoaderCircle size={14} aria-hidden className="animate-spin" />{olderOnScroll.loadingLabel}</span>
          : olderOnScroll.failed ? <span role="alert" className={olderChip}>{olderOnScroll.failedLabel}
            <button type="button" className="inline-flex min-h-11 lg:min-h-8 items-center gap-1 font-medium text-blue-300" disabled={loadingOlder} onClick={askOlder}><RotateCcw size={14} aria-hidden />{olderOnScroll.retryLabel}</button>
          </span>
          // Nothing to scroll: the wheel and a swipe still work, the keyboard gets a button that shows itself on focus.
          : older.short ? <button type="button" className={`${olderChip} min-h-8 sr-only focus:not-sr-only focus:!px-3`} disabled={loadingOlder} onClick={askOlder}>{olderOnScroll.label}</button> : null}
      </div> : null}
      <div
        ref={scrollRef}
        role="region"
        aria-label={tx("Message history")}
        tabIndex={0}
        style={automatic ? { overflowAnchor: "none" } : undefined}
        {...older.handlers}
        onScroll={(event) => {
          older.handlers?.onScroll();
          const element = event.currentTarget;
          reportNearBottom(element.scrollHeight - element.scrollTop - element.clientHeight < 80, element);
        }}
        className="app-scrollbar min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-3 py-4 md:px-5"
      >
        {!olderOnScroll && hasOlder && onLoadOlder ? <div className="mb-4 text-center"><Button variant="secondary" className={presentation === "telegram" ? themedOlder : undefined} disabled={loadingOlder} onClick={onLoadOlder}>{loadingOlder ? tx("Loading…") : tx("Load older messages")}</Button></div> : null}
        {loading && !messages.length ? <p role="status" className="py-12 text-center text-sm text-neutral-400">{tx("Loading messages…")}</p> : null}
        {error && <ErrorState text={tx("Messages could not be loaded.")} onRetry={onRetry} />}
        {!loading && !error && !messages.length ? <p role="status" className="py-12 text-center text-sm text-neutral-400">{emptyText}</p> : null}
        <ol aria-label={tx("Messages")} className="space-y-3">
          {groups.map((group, index) => {
            const first = group[0];
            const day = new Date(first.sentAt);
            const previous = index > 0 ? new Date(groups[index - 1].at(-1)!.sentAt) : null;
            const showDay = !Number.isNaN(day.getTime()) && (!previous || Number.isNaN(previous.getTime()) || day.toDateString() !== previous.toDateString());
            const bubbles = group.map((message) => {
              const actionId = `${threadId ?? ""}:${message.id}`;
              return <MessageBubble
                key={message.id}
                message={message}
                contextMenuOnly={contextMenuOnly}
                capabilities={capabilities}
                actions={{ ...actions, onJumpToReply: (id) => {
                  const original = Array.from(scrollRef.current?.querySelectorAll<HTMLElement>("[data-message-id]") ?? []).find((item) => item.dataset.messageId === id);
                  if (original) { releaseScroll(); original.scrollIntoView({ block: "center", behavior: "smooth" }); original.tabIndex = -1; original.focus({ preventScroll: true }); return true; }
                  if (!actions?.onJumpToReply) return false;
                  actions.onJumpToReply(id);
                  return true;
                } }}
                actionsOpen={activeActionsId === actionId}
                onActionsOpenChange={actions || !contextMenuOnly ? (open) => setActiveActionsId((current) => open ? actionId : current === actionId ? null : current) : undefined}
                onRetry={capabilities.canSend && message.status === "failed" && retryMessage ? () => retryMessage(message) : undefined}
              />;
            });
            return <Fragment key={first.id}>
              {showDay ? <li className="py-2 text-center text-xs text-neutral-400"><time className={presentation === "telegram" ? colors.details : contextMenuOnly ? "rounded-full bg-neutral-800 px-3 py-1 text-neutral-200" : undefined} dateTime={first.sentAt}>{formatDayLabel(day)}</time></li> : null}
              {group.length > 1 ? <li className={`flex ${first.direction === "outgoing" ? "justify-end" : "justify-start"}`}>
                <ol aria-label={tx("Media album")} className="flex min-w-0 max-w-full flex-wrap gap-2 rounded-xl border border-neutral-700 p-1.5">
                  {bubbles}
                </ol>
              </li> : bubbles}
            </Fragment>;
          })}
        </ol>
      </div>
      </div>
      {composer}
    </div>
  );
}
