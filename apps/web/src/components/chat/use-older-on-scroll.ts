"use client";

import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent, type TouchEvent, type WheelEvent } from "react";

/** The next portion is asked for this far before the very beginning. */
const START_ZONE = 200;
/** Wheel events closer than this belong to one movement, inertia included. */
const GESTURE_GAP_MS = 300;
const UP_KEYS = ["ArrowUp", "PageUp", "Home"];

const place = (element: HTMLElement, node: HTMLElement) =>
  node.getBoundingClientRect().top - element.getBoundingClientRect().top + element.scrollTop;

/**
 * Loads older messages when a person scrolls up to the beginning of the thread.
 *
 * One approach asks for one portion: after a request the next one needs the reader
 * to leave the beginning, or to start a new movement. Nothing is asked for on open,
 * by the thread moving itself, while a request runs, or after a failure: the end of
 * the saved history continues in Telegram, through accounts that also publish.
 */
export function useOlderOnScroll({ enabled, element: ref, hasOlder, busy, failed, onLoad, messages, threadId }: {
  enabled: boolean;
  element: { current: HTMLDivElement | null };
  hasOlder: boolean;
  busy: boolean;
  failed: boolean;
  onLoad?: () => void;
  messages: readonly { id: string }[];
  threadId?: string;
}) {
  const armed = useRef(true);
  const byPerson = useRef(false);
  const lastTop = useRef(0);
  const lastWheel = useRef(-Infinity);
  const touchY = useRef<number | null>(null);
  const [short, setShort] = useState(false);

  const load = () => {
    const element = ref.current;
    if (!element || !enabled || !armed.current || !hasOlder || busy || failed || element.scrollTop > START_ZONE) return;
    armed.current = false;
    onLoad?.();
  };

  /** The thread moves by itself: such a move must never read as the person's. */
  const release = useCallback(() => { byPerson.current = false; }, []);

  const first = useRef({ threadId, id: "", top: 0 });
  const added = useRef(0);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!enabled || !element) return;
    if (first.current.threadId !== threadId) armed.current = true;
    const nodes = Array.from(element.querySelectorAll<HTMLElement>("[data-message-id]"));
    const known = nodes.find((item) => item.dataset.messageId === first.current.id);
    added.current = known ? Math.max(0, place(element, known) - first.current.top) : 0;
    const node = nodes[0];
    first.current = { threadId, id: node?.dataset.messageId ?? "", top: node ? place(element, node) : 0 };
    lastTop.current = element.scrollTop;
    byPerson.current = false;
    const measure = () => setShort(element.scrollHeight <= element.clientHeight);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    for (const child of element.children) observer.observe(child);
    return () => observer.disconnect();
  }, [enabled, ref, messages, threadId]);

  /** How far the message that used to be first has moved down, whatever else has changed its height since. */
  const addedAbove = useCallback(() => added.current, []);

  const handlers = {
    onScroll: () => {
      const top = ref.current?.scrollTop ?? 0;
      const up = top < lastTop.current;
      lastTop.current = top;
      if (top > START_ZONE) armed.current = true;
      else if (up && byPerson.current) load();
    },
    onWheel: (event: WheelEvent) => {
      byPerson.current = true;
      if (event.timeStamp - lastWheel.current > GESTURE_GAP_MS) armed.current = true;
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
    // Dragging the scrollbar.
    onPointerDown: () => { byPerson.current = true; },
  };
  return { handlers: enabled ? handlers : undefined, addedAbove, release, short: enabled && short };
}
