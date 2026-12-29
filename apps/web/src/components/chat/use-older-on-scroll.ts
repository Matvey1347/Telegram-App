"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type TouchEvent, type WheelEvent } from "react";

/** The next portion is asked for this far before the very beginning. */
const START_ZONE = 200;
/** Wheel events closer than this belong to one movement, inertia included. */
const GESTURE_GAP_MS = 300;
const UP_KEYS = ["ArrowUp", "PageUp", "Home"];

const place = (element: HTMLElement, node: HTMLElement) =>
  node.getBoundingClientRect().top - element.getBoundingClientRect().top + element.scrollTop;

const atEnd = (element: HTMLElement) => element.scrollTop >= element.scrollHeight - element.clientHeight - 1;

/**
 * Loads older messages when a person scrolls up to the beginning of the thread.
 *
 * One movement of the hand asks for one portion: the wheel after a pause, a new touch,
 * a new key press or a new drag of the scrollbar. The same movement going on, inertia
 * included, asks for nothing more, wherever the thread has moved meanwhile. Nothing is
 * asked for on open, by the thread moving itself, while a request runs, or after a
 * failure: the end of the saved history continues in Telegram, through accounts that also publish.
 *
 * The reader's place is held here and in ChatThread, for portions and for pictures that grow
 * above it. The browser's own scroll anchoring must be off, or the thread moves twice.
 */
export function useOlderOnScroll({ enabled, element: ref, nearBottom, hasOlder, busy, failed, onLoad, messages, threadId }: {
  enabled: boolean;
  element: { current: HTMLDivElement | null };
  nearBottom: { readonly current: boolean };
  hasOlder: boolean;
  busy: boolean;
  failed: boolean;
  onLoad?: () => void;
  messages: readonly { id: string }[];
  threadId?: string;
}) {
  const armed = useRef(false);
  const byPerson = useRef(false);
  const lastTop = useRef(0);
  const lastWheel = useRef(-Infinity);
  const portionAt = useRef(-Infinity);
  const touchY = useRef<number | null>(null);
  const [short, setShort] = useState(false);

  const load = () => {
    const element = ref.current;
    if (!element || !enabled || !armed.current || !hasOlder || busy || failed || element.scrollTop > START_ZONE) return;
    armed.current = false;
    onLoad?.();
  };

  /** The thread moves by itself: such a move must never read as the person's. */
  const release = useCallback(() => {
    armed.current = false;
    byPerson.current = false;
  }, []);
  const releaseMouse = useCallback((event: globalThis.PointerEvent) => {
    if (event.pointerType === "mouse") release();
  }, [release]);

  useEffect(() => {
    if (!enabled) return;
    window.addEventListener("pointerup", releaseMouse);
    window.addEventListener("pointercancel", releaseMouse);
    return () => {
      window.removeEventListener("pointerup", releaseMouse);
      window.removeEventListener("pointercancel", releaseMouse);
    };
  }, [enabled, releaseMouse]);

  const first = useRef({ threadId, id: "", top: 0 });
  const added = useRef(0);
  const places = useRef<{ node: HTMLElement; top: number }[]>([]);
  const height = useRef(0);
  /** Moves the thread by as much as the first message in view has moved since its place was saved. */
  const hold = useCallback((element: HTMLElement) => {
    // When the thread gets shorter at its end, the browser cuts the scroll before we look.
    const from = atEnd(element) ? Math.max(element.scrollTop, lastTop.current) : element.scrollTop;
    const saved = places.current.filter((item) => item.node.isConnected);
    const seen = saved.find((item) => item.top >= from) ?? saved.at(-1);
    const moved = seen ? place(element, seen.node) - seen.top : 0;
    if (moved) element.scrollTop = from + moved;
    lastTop.current = element.scrollTop;
  }, []);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!enabled || !element) return;
    if (first.current.threadId !== threadId) armed.current = false;
    const nodes = Array.from(element.querySelectorAll<HTMLElement>("[data-message-id]"));
    const known = nodes.find((item) => item.dataset.messageId === first.current.id);
    added.current = known ? Math.max(0, place(element, known) - first.current.top) : 0;
    const node = nodes[0];
    // Drawing a portion may hold the wheel events back: that gap is not a pause of the hand.
    if (known && known !== node) portionAt.current = performance.now();
    first.current = { threadId, id: node?.dataset.messageId ?? "", top: node ? place(element, node) : 0 };
    // The same portion, redrawn: a reaction or an edit may have changed the height above the reader.
    if (known && known === node) hold(element);
    lastTop.current = element.scrollTop;
    byPerson.current = false;
    const savePlaces = () => {
      places.current = nodes.map((item) => ({ node: item, top: place(element, item) }));
      height.current = element.scrollHeight;
    };
    savePlaces();
    const measure = () => setShort(element.scrollHeight <= element.clientHeight);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      // The thread itself resized at its end: it is pinned to the last message instead.
      if (!nearBottom.current || entries.every((entry) => entry.target !== element)) hold(element);
      savePlaces();
      measure();
    });
    observer.observe(element);
    for (const child of element.children) observer.observe(child);
    return () => observer.disconnect();
  }, [enabled, ref, nearBottom, hold, messages, threadId]);

  /** How far the message that used to be first has moved down, whatever else has changed its height since. */
  const addedAbove = useCallback(() => added.current, []);

  const handlers = {
    onScroll: () => {
      const element = ref.current;
      if (!element) return;
      const top = element.scrollTop;
      // Cut by a thread that got shorter: the observer still needs the place from before that.
      if (top < lastTop.current && element.scrollHeight < height.current && atEnd(element)) return;
      const up = top < lastTop.current;
      lastTop.current = top;
      if (up && byPerson.current) load();
    },
    onWheel: (event: WheelEvent) => {
      byPerson.current = true;
      if (event.timeStamp - Math.max(lastWheel.current, portionAt.current) > GESTURE_GAP_MS) armed.current = true;
      lastWheel.current = event.timeStamp;
      if (event.deltaY < 0) load();
    },
    onTouchStart: (event: TouchEvent) => {
      armed.current = true;
      touchY.current = event.touches[0]?.clientY ?? null;
    },
    onTouchMove: (event: TouchEvent) => {
      byPerson.current = true;
      const y = event.touches[0]?.clientY;
      if (y === undefined) return;
      if (touchY.current !== null && y > touchY.current) load();
      touchY.current = y;
    },
    onKeyDown: (event: KeyboardEvent) => {
      if (event.target !== event.currentTarget || !UP_KEYS.includes(event.key)) return;
      byPerson.current = true;
      if (!event.repeat) armed.current = true;
      load();
    },
    // Dragging the scrollbar: only then the thread itself is pressed.
    onPointerDown: (event: ReactPointerEvent) => {
      if (event.target !== event.currentTarget) return;
      byPerson.current = true;
      armed.current = true;
    },
  };
  return { handlers: enabled ? handlers : undefined, addedAbove, release, short: enabled && short };
}
