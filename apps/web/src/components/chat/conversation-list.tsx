"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { BellOff, Check } from "lucide-react";
import { Button, ErrorState } from "@/components/ui/primitives";
import { useChatLongPress } from "./use-chat-long-press";
import { ConversationSwipeRow, type ConversationSwipeActions } from "./conversation-swipe-row";
import type { ChatConversation } from "./types";
import { useUiLocale, useUiText } from "@/i18n/ui-text";

const ROW_HEIGHT = 88;
const OVERSCAN = 4;
const INITIAL_HEIGHT = 640;

function activityTime(value?: string | null, locale?: string) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
}

function ConversationTags({ tags }: { tags: NonNullable<ChatConversation["tags"]> }) {
  return (
    <span className="flex min-w-0 max-w-[45%] items-center gap-1 overflow-hidden">
      {tags.map((tag) => (
        <span
          key={tag.id}
          title={tag.name}
          className="inline-flex min-w-0 items-center gap-1 rounded-full border px-1.5 text-[10px] leading-tight [&>svg]:shrink-0"
          style={/^#[0-9a-f]{6}$/i.test(tag.color ?? "")
            ? { borderColor: `${tag.color}80`, backgroundColor: `${tag.color}22`, color: tag.color! }
            : undefined}
        >
          {tag.icon}
          <span className="truncate">{tag.name}</span>
        </span>
      ))}
    </span>
  );
}

export type ConversationSelection = {
  active: boolean;
  selectedIds: ReadonlySet<string>;
  onToggle: (id: string) => void;
  /** Touch long press on a row while not selecting; replaces the context menu. */
  onLongPress?: (id: string) => void;
};

/** A bounded DOM window keeps long server-paginated lists cheap to render. */
export function ConversationList({
  items,
  selectedId,
  onSelect,
  onContextMenu,
  onPreview,
  swipeActions,
  emptyText: emptyTextProp,
  loading = false,
  error = false,
  errorText: errorTextProp,
  onRetry,
  onLoadMore,
  hasMore = false,
  loadingMore = false,
  preloadPages = false,
  compact = false,
  dividers = false,
  selection,
  header,
}: {
  items: ChatConversation[];
  selectedId?: string | null;
  onSelect: (id: string) => void;
  onContextMenu?: (id: string, point: { x: number; y: number }) => void;
  onPreview?: (id: string) => void;
  /** Rows with actions can be swiped; return undefined to keep a row plain. */
  swipeActions?: (id: string) => ConversationSwipeActions | undefined;
  emptyText?: string;
  loading?: boolean;
  error?: boolean;
  errorText?: string;
  onRetry?: () => void;
  onLoadMore?: () => void;
  hasMore?: boolean;
  loadingMore?: boolean;
  preloadPages?: boolean;
  compact?: boolean;
  dividers?: boolean;
  /** Telegram-style edit mode: rows become checkable and swipe/menu give way. */
  selection?: ConversationSelection;
  header?: ReactNode;
}) {
  const tx = useUiText();
  const uiLocale = useUiLocale();
  const emptyText = emptyTextProp ?? tx("No conversations found.");
  const errorText = errorTextProp ?? tx("Conversations could not be loaded.");
  const selecting = Boolean(selection?.active);
  const rowHeight = compact ? 64 : ROW_HEIGHT;
  const scrollRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const longPress = useChatLongPress();
  const [viewport, setViewport] = useState({ top: 0, height: INITIAL_HEIGHT });
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [swipedId, setSwipedId] = useState<string | null>(null);
  const requestingMore = useRef(false);
  useEffect(() => { if (!loadingMore) requestingMore.current = false; }, [loadingMore, items.length]);
  const activeIndex = Math.max(
    0,
    items.findIndex((item) => item.id === (focusedId ?? selectedId)),
  );
  const start = Math.max(0, Math.min(items.length - 1, Math.floor(viewport.top / rowHeight) - OVERSCAN));
  const end = Math.min(
    items.length,
    Math.ceil((viewport.top + viewport.height) / rowHeight) + OVERSCAN,
  );

  useEffect(() => {
    const element = scrollRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      setViewport({ top: Math.max(0, element.scrollTop - (headerRef.current?.offsetHeight ?? 0)), height: element.clientHeight || INITIAL_HEIGHT });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!preloadPages || error || !hasMore || loadingMore || !onLoadMore || requestingMore.current) return;
    const element = scrollRef.current;
    if (!element || (items.length > 100 && element.scrollHeight - element.scrollTop - element.clientHeight >= 1400)) return;
    const timer = window.setTimeout(() => {
      if (requestingMore.current) return;
      requestingMore.current = true;
      onLoadMore();
    }, 160);
    return () => window.clearTimeout(timer);
  }, [preloadPages, error, hasMore, loadingMore, onLoadMore, items.length]);

  useEffect(() => {
    if (!selecting || !focusedId) return;
    const index = items.findIndex((item) => item.id === focusedId);
    const row = listRef.current?.querySelector<HTMLElement>(`[id="${listId}-${index}"]`);
    if (row && row !== row.ownerDocument.activeElement) row.focus({ preventScroll: true });
  }, [selecting, focusedId, items, listId, start, end]);

  const changeSwipe = (nextId: string | null) => {
    const listbox = listRef.current;
    const focused = listbox?.ownerDocument.activeElement;
    if (focused && listbox?.contains(focused) && focused.closest("[data-swipe-panel]")) {
      listbox.focus({ preventScroll: true });
    }
    setSwipedId(nextId);
  };

  const navigate = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && swipedId) {
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.focus({ preventScroll: true });
      changeSwipe(null);
      return;
    }
    if ((event.target as Element).closest("[data-swipe-panel]")) return;
    if (!items.length) return;
    if (selecting && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      selection!.onToggle(items[activeIndex].id);
      return;
    }
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      if (onContextMenu) { event.preventDefault(); const rect = event.currentTarget.querySelector(`[id="${listId}-${activeIndex}"]`)?.getBoundingClientRect(); onContextMenu(items[activeIndex].id, { x: rect?.left ?? 0, y: rect?.top ?? 0 }); }
      return;
    }
    let next = activeIndex;
    if (event.key === "ArrowDown") next = Math.min(items.length - 1, next + 1);
    else if (event.key === "ArrowUp") next = Math.max(0, next - 1);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = items.length - 1;
    else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onSelect(items[activeIndex].id);
      return;
    } else return;
    event.preventDefault();
    setFocusedId(items[next].id);
    const element = scrollRef.current;
    if (!element) return;
    const top = next * rowHeight + (headerRef.current?.offsetHeight ?? 0);
    const height = element.clientHeight || viewport.height;
    if (event.key === "Home") element.scrollTop = 0;
    else if (top < element.scrollTop) element.scrollTop = top;
    else if (top + rowHeight > element.scrollTop + height)
      element.scrollTop = top + rowHeight - height;
    setViewport({ top: Math.max(0, element.scrollTop - (headerRef.current?.offsetHeight ?? 0)), height });
  };

  return (
    <div
      ref={scrollRef}
      className="app-scrollbar min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain"
      onScroll={(event) => {
        const element = event.currentTarget;
        setViewport({ top: Math.max(0, element.scrollTop - (headerRef.current?.offsetHeight ?? 0)), height: element.clientHeight || INITIAL_HEIGHT });
        if (swipedId) changeSwipe(null);
        if (hasMore && !error && onLoadMore && !loadingMore && !requestingMore.current && element.scrollHeight - element.scrollTop - element.clientHeight < (preloadPages ? Math.max(1400, element.clientHeight * 2) : 120)) {
          requestingMore.current = true;
          onLoadMore();
        }
      }}
    >
      {header && <div ref={headerRef}>{header}</div>}
      {loading && !items.length ? (
        <div aria-label={tx("Loading conversations")} aria-busy="true" className="space-y-3 p-3">
          {Array.from({ length: 6 }, (_, index) => <div key={index} className="h-[76px] animate-pulse rounded-lg bg-neutral-800/60" />)}
        </div>
      ) : null}
      {error && !items.length && <div className="grid min-h-full place-items-center p-3"><ErrorState text={errorText} onRetry={onRetry} /></div>}
      {error && items.length > 0 && <div className="p-3"><ErrorState text={tx("Could not load more conversations.")} onRetry={onRetry} /></div>}
      {!loading && !error && !items.length ? <p role="status" className="px-4 py-12 text-center text-sm text-neutral-400">{emptyText}</p> : null}
      {items.length ? (
        <div
          ref={listRef}
          role={selecting ? "group" : "listbox"}
          aria-label={tx("Conversation list")}
          aria-activedescendant={!selecting && activeIndex >= start && activeIndex < end ? `${listId}-${activeIndex}` : undefined}
          tabIndex={selecting && activeIndex >= start && activeIndex < end ? -1 : 0}
          onKeyDown={navigate}
          className="relative outline-offset-[-2px]"
          style={{ height: items.length * rowHeight }}
        >
          <div style={{ transform: `translateY(${start * rowHeight}px)` }}>
            {items.slice(start, end).map((item, offset) => {
              const index = start + offset;
              const actions = selecting ? undefined : swipeActions?.(item.id);
              const checked = selection?.selectedIds.has(item.id) ?? false;
              const row = (
                <button
                  id={`${listId}-${index}`}
                  key={item.id}
                  type="button"
                  role={selecting ? "checkbox" : "option"}
                  aria-selected={selecting ? undefined : item.id === selectedId}
                  aria-checked={selecting ? checked : undefined}
                  aria-posinset={index + 1}
                  aria-setsize={items.length}
                  tabIndex={selecting && index === activeIndex ? 0 : -1}
                  onFocus={selecting ? () => setFocusedId(item.id) : undefined}
                  onPointerDown={selection || onContextMenu || onPreview ? (event) => {
                    if (selecting) return;
                    const point = { x: event.clientX, y: event.clientY };
                    longPress.begin(event, () => {
                      if (selection?.onLongPress) {
                        setFocusedId(item.id);
                        selection.onLongPress(item.id);
                      } else if (onContextMenu) {
                        setFocusedId(item.id);
                        onContextMenu(item.id, point);
                      } else onPreview?.(item.id);
                    });
                  } : undefined}
                  onPointerMove={longPress.move}
                  onPointerUp={longPress.cancel}
                  onPointerCancel={longPress.cancel}
                  onClick={() => {
                    if (longPress.consume()) return;
                    setFocusedId(item.id);
                    if (selecting) selection!.onToggle(item.id); else onSelect(item.id);
                  }}
                  onContextMenu={onContextMenu && !selecting ? (event) => { event.preventDefault(); if (!longPress.triggered()) { setFocusedId(item.id); onContextMenu(item.id, { x: event.clientX, y: event.clientY }); } } : undefined}
                  style={{ height: rowHeight }}
                  className={`relative flex w-full min-w-0 select-none items-center gap-3 [-webkit-touch-callout:none] rounded-xl border border-transparent px-3 text-left transition-colors hover:bg-neutral-800/70 ${item.id === selectedId ? "border-blue-400/35 bg-blue-500/20" : ""} ${focusedId === item.id ? "ring-1 ring-inset ring-blue-500/60" : ""} ${dividers && item.id !== selectedId && index < items.length - 1 ? "after:pointer-events-none after:absolute after:inset-s-[61px] after:inset-e-3 after:bottom-0 after:border-b after:border-neutral-700/45" : ""}`}
                >
                  {selecting && <span aria-hidden className={`grid size-5 shrink-0 place-items-center rounded-full border ${checked ? "border-blue-500 bg-blue-500 text-white" : "border-neutral-500"}`}>{checked && <Check size={13} strokeWidth={3} />}</span>}
                  <IconAvatar icon={item.avatarPresentation} label={item.title} size={compact ? "md" : "lg"} className="!rounded-full" decorative />
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span title={item.title} className="min-w-[1ch] shrink-[3] truncate text-sm font-semibold text-neutral-100">{item.title}</span>
                      {item.status && item.statusIcon && <span title={item.statusTitle ?? item.status} className="inline-flex min-w-0 max-w-[52%] shrink-0 items-center gap-1 rounded-full bg-neutral-700/55 px-1.5 py-0.5 text-[10px] leading-none text-neutral-200">{item.statusIcon}<span className="truncate">{item.status}</span>{item.statusSuffix}</span>}
                      {item.tags?.length ? <ConversationTags tags={item.tags} /> : null}
                      {item.muted && <BellOff size={13} className="shrink-0 text-neutral-400" aria-label={tx("Notifications muted")} />}
                      <time dateTime={item.lastActivityAt ?? undefined} className="ml-auto shrink-0 text-[10px] text-neutral-400">{activityTime(item.lastActivityAt, uiLocale)}</time>
                    </span>
                    <span className="mt-1 flex min-w-0 items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-xs text-neutral-400">{item.preview || tx("No message preview")}</span>
                      {item.unreadCount > 0 ? <span className={`grid size-5 shrink-0 place-items-center rounded-full tabular-nums text-[10px] font-semibold ${item.muted ? "bg-neutral-700 text-neutral-300" : "bg-blue-500 text-white"}`} aria-label={tx("{count} unread", { count: item.unreadCount })}>{item.unreadCount > 99 ? "99+" : item.unreadCount}</span> : null}
                    </span>
                    {Boolean((!item.statusIcon && item.status) || item.subtitle) && (
                      <span className="mt-0.5 block truncate text-[10px] text-neutral-400">
                        {[!item.statusIcon && item.status, item.subtitle].filter(Boolean).join(" · ")}
                      </span>
                    )}
                  </span>
                </button>
              );
              return actions ? <ConversationSwipeRow key={item.id} height={rowHeight} actions={actions}
                open={swipedId === item.id} onOpenChange={(open) => changeSwipe(open ? item.id : null)}>{row}</ConversationSwipeRow> : row;
            })}
          </div>
        </div>
      ) : null}
      {hasMore && onLoadMore && !preloadPages ? <div className="p-3"><Button variant="secondary" className="w-full" disabled={loadingMore} onClick={onLoadMore}>{loadingMore ? tx("Loading…") : tx("Load older conversations")}</Button></div> : null}
    </div>
  );
}
