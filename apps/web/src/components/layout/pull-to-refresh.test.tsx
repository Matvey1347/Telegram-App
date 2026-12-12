import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PullToRefresh } from "./pull-to-refresh";
import { PULL_REFRESH_THRESHOLD } from "./use-pull-to-refresh";

vi.mock("@/providers/i18n-provider", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

const indicator = () => document.querySelector("[data-pull-refresh-indicator]");
const touch = (type: string, x: number, y: number, target: Element | Window = window) =>
  fireEvent(target, Object.assign(new Event(type, { bubbles: true }), { touches: type === "touchend" ? [] : [{ clientX: x, clientY: y }] }));
// Damped distance is half the finger travel.
const FULL_PULL = PULL_REFRESH_THRESHOLD * 2 + 10;
const pull = (target?: Element, x = 50, dx = 0) => {
  touch("touchstart", x, 100, target);
  touch("touchmove", x + dx, 100 + FULL_PULL, target);
  touch("touchend", x, 0, target);
};
const setViewport = (mobile: boolean) =>
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: () => ({ matches: mobile }),
  });

describe("PullToRefresh", () => {
  beforeEach(() => {
    Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
    setViewport(true);
  });
  afterEach(() => {
    document.body.style.overflow = "";
    document.body.innerHTML = "";
  });

  it("refreshes when pulled down past the threshold from the top and shows feedback", () => {
    const onRefresh = vi.fn();
    render(<PullToRefresh onRefresh={onRefresh} refreshing={false} />);
    touch("touchstart", 50, 100);
    touch("touchmove", 50, 100 + FULL_PULL);
    expect(indicator()).not.toBeNull();
    touch("touchend", 50, 0);
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(indicator()).toBeNull();
  });

  it("suppresses the browser's native pull-to-refresh on mobile and restores it on unmount", () => {
    const { unmount } = render(<PullToRefresh onRefresh={vi.fn()} refreshing={false} />);
    expect(document.documentElement.style.overscrollBehaviorY).toBe("none");
    unmount();
    expect(document.documentElement.style.overscrollBehaviorY).toBe("");
  });

  it("does not refresh for a short pull", () => {
    const onRefresh = vi.fn();
    render(<PullToRefresh onRefresh={onRefresh} refreshing={false} />);
    touch("touchstart", 50, 100);
    touch("touchmove", 50, 110);
    touch("touchend", 50, 0);
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it("ignores gestures when the page is scrolled, a modal locks scroll, or a refresh is running", () => {
    const onRefresh = vi.fn();
    const { rerender } = render(<PullToRefresh onRefresh={onRefresh} refreshing={false} />);
    Object.defineProperty(window, "scrollY", { value: 50, configurable: true });
    pull();
    Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
    document.body.style.overflow = "hidden";
    pull();
    document.body.style.overflow = "";
    rerender(<PullToRefresh onRefresh={onRefresh} refreshing />);
    pull();
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it("ignores pulls on desktop widths and never touches native overscroll there", () => {
    setViewport(false);
    const onRefresh = vi.fn();
    render(<PullToRefresh onRefresh={onRefresh} refreshing={false} />);
    pull();
    expect(onRefresh).not.toHaveBeenCalled();
    expect(document.documentElement.style.overscrollBehaviorY).toBe("");
  });

  it("ignores drags that start inside dropdowns, dialogs or opted-out areas", () => {
    const onRefresh = vi.fn();
    render(
      <>
        <PullToRefresh onRefresh={onRefresh} refreshing={false} />
        <ul role="listbox"><li data-testid="option">A</li></ul>
        <div role="dialog"><span data-testid="in-dialog">B</span></div>
        <div data-no-pull-refresh><span data-testid="opted-out">C</span></div>
      </>,
    );
    for (const id of ["option", "in-dialog", "opted-out"]) pull(screen.getByTestId(id));
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it("ignores mostly horizontal drags", () => {
    const onRefresh = vi.fn();
    render(<PullToRefresh onRefresh={onRefresh} refreshing={false} />);
    pull(undefined, 50, FULL_PULL * 2);
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it("shows the spinner only for pull-triggered refreshes, not the header button", () => {
    const onRefresh = vi.fn();
    const { rerender } = render(<PullToRefresh onRefresh={onRefresh} refreshing={false} />);
    rerender(<PullToRefresh onRefresh={onRefresh} refreshing />);
    expect(indicator()).toBeNull();
    rerender(<PullToRefresh onRefresh={onRefresh} refreshing={false} />);
    pull();
    rerender(<PullToRefresh onRefresh={onRefresh} refreshing />);
    expect(indicator()).not.toBeNull();
    rerender(<PullToRefresh onRefresh={onRefresh} refreshing={false} />);
    expect(indicator()).toBeNull();
  });
});
