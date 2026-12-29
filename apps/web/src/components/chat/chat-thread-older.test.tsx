import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ChatThread } from "./chat-thread";
import type { ChatMessage } from "./types";

const message = (id: string) => ({ id, direction: "incoming", text: `Text ${id}`, sentAt: "2026-12-20T10:00:00.000Z", status: "sent",
  ...(id === "m2" ? { replyTo: { id: "m1", text: "Quoted" } } : {}) }) as unknown as ChatMessage;
const labels = { label: "Earlier", loadingLabel: "Loading earlier", failedLabel: "Did not load", retryLabel: "Retry" };
const capabilities = { canSend: false, canReply: false, canEdit: false, canDelete: false, canReact: false, canForward: false } as never;

function setup({ height = 2000, top = 1500 }: { height?: number; top?: number } = {}) {
  const onLoadOlder = vi.fn();
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const tree = (props: { busy?: boolean; failed?: boolean; hasOlder?: boolean; ids?: string[] } = {}) => <ChatThread threadId="one"
    messages={(props.ids ?? ["m1", "m2"]).map(message)} capabilities={capabilities} hasOlder={props.hasOlder ?? true} loadingOlder={props.busy} onLoadOlder={onLoadOlder}
    olderOnScroll={{ pending: Boolean(props.busy), failed: Boolean(props.failed), ...labels }} />;
  const view = render(tree());
  const history = screen.getByRole("region", { name: "Message history" });
  Object.defineProperties(history, { scrollHeight: { value: height, configurable: true }, clientHeight: { value: 300 }, scrollTop: { value: top, writable: true } });
  view.rerender(tree({ ids: ["m1", "m2"] }));
  const scrollTo = (value: number) => { history.scrollTop = value; fireEvent.scroll(history); };
  /** `pause` separates two movements of the hand. */
  const wheel = (deltaY = -40, pause = false) => {
    now += pause ? 1000 : 16;
    const event = new WheelEvent("wheel", { deltaY, bubbles: true });
    Object.defineProperty(event, "timeStamp", { value: now });
    fireEvent(history, event);
  };
  return { onLoadOlder, history, scrollTo, wheel, wait: (ms: number) => { now += ms; }, update: (props: Parameters<typeof tree>[0]) => view.rerender(tree(props)) };
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("asks for nothing on open or when the thread moves by itself", () => {
  const { onLoadOlder, scrollTo } = setup();
  scrollTo(150);
  scrollTo(0);
  expect(onLoadOlder).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Earlier" })).toBeNull();
});

it("asks for one portion per movement of the hand", () => {
  const { onLoadOlder, scrollTo, wheel } = setup();
  wheel(-40, true);
  scrollTo(190);
  for (const top of [120, 40, 0]) { wheel(); scrollTo(top); }
  for (let index = 0; index < 20; index++) wheel();
  expect(onLoadOlder).toHaveBeenCalledTimes(1);
});

it("does not let inertia ask again after a portion has moved the thread down", () => {
  const { onLoadOlder, scrollTo, wheel, update, wait } = setup();
  wheel(-40, true);
  scrollTo(100);
  update({ busy: true });
  // Drawing the portion holds the page for longer than a pause between movements.
  wait(500);
  update({ ids: ["m0", "m1", "m2"] });
  scrollTo(1400);
  for (const top of [900, 400, 100, 0]) { wheel(); scrollTo(top); }
  expect(onLoadOlder).toHaveBeenCalledTimes(1);
  wheel(-40, true);
  expect(onLoadOlder).toHaveBeenCalledTimes(2);
});

it("does not repeat an empty portion until the reader starts a new movement", () => {
  const { onLoadOlder, scrollTo, wheel, update } = setup();
  wheel(-40, true);
  scrollTo(0);
  update({ busy: true });
  update({});
  wheel();
  scrollTo(0);
  expect(onLoadOlder).toHaveBeenCalledTimes(1);
  wheel(-40, true);
  expect(onLoadOlder).toHaveBeenCalledTimes(2);
});

it("sends no second request while one runs", () => {
  const { onLoadOlder, scrollTo, wheel, update } = setup();
  update({ busy: true });
  expect(screen.getByRole("status")).toHaveTextContent("Loading earlier");
  wheel(-40, true);
  scrollTo(0);
  wheel(-40, true);
  expect(onLoadOlder).not.toHaveBeenCalled();
});

it("stops after a failure and goes on only from Retry", () => {
  const { onLoadOlder, scrollTo, wheel, update } = setup();
  update({ failed: true });
  wheel(-40, true);
  scrollTo(0);
  scrollTo(900);
  wheel(-40, true);
  scrollTo(0);
  expect(onLoadOlder).not.toHaveBeenCalled();
  expect(screen.getByRole("alert")).toHaveTextContent("Did not load");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(onLoadOlder).toHaveBeenCalledTimes(1);
});

it("stops for good at the end of the history", () => {
  const { onLoadOlder, scrollTo, wheel, update } = setup({ height: 200, top: 0 });
  update({ hasOlder: false });
  wheel(-40, true);
  scrollTo(0);
  expect(onLoadOlder).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Earlier" })).toBeNull();
});

it("in a chat too short to scroll answers a wheel or a swipe up, and gives the keyboard a button", () => {
  const { onLoadOlder, history, wheel } = setup({ height: 200, top: 0 });
  wheel(40, true);
  expect(onLoadOlder).not.toHaveBeenCalled();
  wheel(-40, true);
  wheel();
  expect(onLoadOlder).toHaveBeenCalledTimes(1);
  fireEvent.touchStart(history, { touches: [{ clientY: 100 }] });
  fireEvent.touchMove(history, { touches: [{ clientY: 90 }] });
  expect(onLoadOlder).toHaveBeenCalledTimes(1);
  fireEvent.touchMove(history, { touches: [{ clientY: 130 }] });
  fireEvent.touchMove(history, { touches: [{ clientY: 180 }] });
  expect(onLoadOlder).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole("button", { name: "Earlier" }));
  expect(onLoadOlder).toHaveBeenCalledTimes(3);
  expect(history).toHaveFocus();
});

it("answers the dragged scrollbar, but not a jump to the quoted message", () => {
  Element.prototype.scrollIntoView = vi.fn();
  const { onLoadOlder, history, scrollTo } = setup();
  const quote = screen.getByRole("button", { name: /Quoted/ });
  fireEvent.pointerDown(quote);
  fireEvent.click(quote);
  scrollTo(150);
  expect(onLoadOlder).not.toHaveBeenCalled();
  scrollTo(900);
  fireEvent.pointerDown(history);
  scrollTo(150);
  expect(onLoadOlder).toHaveBeenCalledTimes(1);
});

it("does not carry a mouse press into a later keyboard focus move", () => {
  const { onLoadOlder, history, scrollTo } = setup();
  fireEvent.pointerDown(history);
  const release = new Event("pointerup", { bubbles: true });
  Object.defineProperty(release, "pointerType", { value: "mouse" });
  fireEvent(history, release);
  fireEvent.keyDown(history, { key: "Tab" });
  scrollTo(150);
  expect(onLoadOlder).not.toHaveBeenCalled();
});

it("keeps touch scrolling active through its release so inertia can reach older messages", () => {
  const { onLoadOlder, history, scrollTo } = setup();
  fireEvent.touchStart(history, { touches: [{ clientY: 100 }] });
  fireEvent.touchMove(history, { touches: [{ clientY: 80 }] });
  const release = new Event("pointerup", { bubbles: true });
  Object.defineProperty(release, "pointerType", { value: "touch" });
  fireEvent(history, release);
  scrollTo(150);
  expect(onLoadOlder).toHaveBeenCalledTimes(1);
});

it("keeps the reader on the same message when a portion arrives above", () => {
  const { history, update } = setup();
  let added = 0;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const id = this.dataset?.messageId;
    return { top: id ? (id === "m1" ? added : id === "m0" && added > 640 ? added - 640 : 0) + 16 - history.scrollTop : 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 } as DOMRect;
  });
  update({ ids: ["m1", "m2"] });
  history.scrollTop = 100;
  added = 640;
  // An image below grew meanwhile: only what stands above the reader may move the thread.
  Object.defineProperty(history, "scrollHeight", { value: 5000, configurable: true });
  update({ ids: ["m0", "m1", "m2"] });
  expect(history.scrollTop).toBe(740);
  // Another portion together with a new message at the bottom.
  added = 940;
  update({ ids: ["m-1", "m0", "m1", "m2", "m3"] });
  expect(history.scrollTop).toBe(1040);
});

it("holds the reader's place alone, without the browser moving the thread a second time", () => {
  const { history } = setup();
  expect(history.style.overflowAnchor).toBe("none");
});

it("keeps the reader on the same message when a picture above it finishes loading", () => {
  const resized: ((entries: { target: Element }[]) => void)[] = [];
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: (entries: { target: Element }[]) => void) { resized.push(callback); }
    observe() {}
    disconnect() {}
  });
  const { history, update } = setup();
  const tops: Record<string, number> = { m1: 0, m2: 600, m3: 900 };
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const id = this.dataset?.messageId;
    return { top: id ? tops[id] - history.scrollTop : 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 } as DOMRect;
  });
  update({ ids: ["m1", "m2", "m3"] });
  history.scrollTop = 500;
  const list = [{ target: screen.getByRole("list", { name: "Messages" }) }];
  const resize = (entries: { target: Element }[]) => act(() => resized.at(-1)!(entries));
  // The picture in m1 grows: m2, the first message in view, stays where it was.
  Object.assign(tops, { m2: 850, m3: 1150 });
  resize(list);
  expect(history.scrollTop).toBe(750);
  resize(list);
  expect(history.scrollTop).toBe(750);
  // A picture below the first message in view moves nothing.
  tops.m3 = 1400;
  resize(list);
  expect(history.scrollTop).toBe(750);
  // A reaction above arrives together with new data.
  Object.assign(tops, { m2: 880, m3: 1430 });
  update({ ids: ["m1", "m2", "m3"] });
  expect(history.scrollTop).toBe(780);
  // At the end of the chat m1 becomes 200 lower: the browser has already cut the scroll by 200.
  history.scrollTop = 1700;
  fireEvent.scroll(history);
  Object.assign(tops, { m2: 680, m3: 1230 });
  Object.defineProperty(history, "scrollHeight", { value: 1800, configurable: true });
  history.scrollTop = 1500;
  // That cut may be reported as a scroll before the resize is.
  fireEvent.scroll(history);
  resize(list);
  expect(history.scrollTop).toBe(1500);
});
