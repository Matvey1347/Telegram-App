import { fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { useFollowChat } from "./use-follow-chat";

afterEach(() => vi.unstubAllGlobals());

it("keeps the last message visible on focus and while the composer grows", () => {
  let resize: () => void = () => {};
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { resize = callback; }
    observe() {}
    disconnect() {}
  });
  function Chat() {
    const list = useRef<HTMLDivElement>(null);
    const follow = useRef(false);
    useFollowChat(list, follow, true);
    return <div><div ref={list} role="log" /><textarea aria-label="Message" /></div>;
  }
  render(<Chat />);
  const list = screen.getByRole("log");
  Object.defineProperty(list, "scrollHeight", { configurable: true, value: 500 });
  fireEvent.focusIn(screen.getByLabelText("Message"));
  expect(list.scrollTop).toBe(500);
  Object.defineProperty(list, "scrollHeight", { configurable: true, value: 700 });
  resize();
  expect(list.scrollTop).toBe(700);
});
