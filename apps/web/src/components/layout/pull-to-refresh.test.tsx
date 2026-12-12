import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PullToRefreshIndicator } from "./pull-to-refresh-indicator";
import { PULL_REFRESH_THRESHOLD, usePullToRefresh } from "./use-pull-to-refresh";

vi.mock("@/providers/i18n-provider", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

function Harness({ onRefresh, refreshing = false }: { onRefresh: () => void; refreshing?: boolean }) {
  const pull = usePullToRefresh({ onRefresh, refreshing });
  return (
    <div>
      <button>inside</button>
      <PullToRefreshIndicator {...pull} refreshing={refreshing} />
    </div>
  );
}

const touch = (type: string, y: number, target: Element | Window = window) =>
  fireEvent(target, Object.assign(new Event(type, { bubbles: true }), { touches: type === "touchend" ? [] : [{ clientY: y }] }));
// Damped distance is half the finger travel.
const FULL_PULL = PULL_REFRESH_THRESHOLD * 2 + 10;

describe("usePullToRefresh", () => {
  beforeEach(() => {
    Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
  });
  afterEach(() => {
    document.body.style.overflow = "";
  });

  it("refreshes when pulled down past the threshold from the top", () => {
    const onRefresh = vi.fn();
    render(<Harness onRefresh={onRefresh} />);
    touch("touchstart", 100);
    touch("touchmove", 100 + FULL_PULL);
    expect(document.querySelector("[data-pull-refresh-indicator]")).not.toBeNull();
    touch("touchend", 0);
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[data-pull-refresh-indicator]")).toBeNull();
  });

  it("does not refresh for a short pull", () => {
    const onRefresh = vi.fn();
    render(<Harness onRefresh={onRefresh} />);
    touch("touchstart", 100);
    touch("touchmove", 110);
    touch("touchend", 0);
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it("ignores gestures when the page is scrolled, a modal locks scroll, or a refresh is running", () => {
    const onRefresh = vi.fn();
    const { rerender } = render(<Harness onRefresh={onRefresh} />);
    Object.defineProperty(window, "scrollY", { value: 50, configurable: true });
    touch("touchstart", 100);
    touch("touchmove", 100 + FULL_PULL);
    touch("touchend", 0);
    Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
    document.body.style.overflow = "hidden";
    touch("touchstart", 100);
    touch("touchmove", 100 + FULL_PULL);
    touch("touchend", 0);
    document.body.style.overflow = "";
    rerender(<Harness onRefresh={onRefresh} refreshing />);
    touch("touchstart", 100);
    touch("touchmove", 100 + FULL_PULL);
    act(() => touch("touchend", 0));
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it("shows a status spinner while refreshing", () => {
    render(<Harness onRefresh={vi.fn()} refreshing />);
    expect(screen.getByRole("status")).toBeInTheDocument();
  });
});
