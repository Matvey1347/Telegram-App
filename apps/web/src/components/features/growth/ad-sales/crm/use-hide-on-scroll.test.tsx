import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useHideOnScroll } from "./use-hide-on-scroll";

function Probe({ list }: { list: string }) {
  const head = useHideOnScroll(list);
  return <div onScrollCapture={head.onScrollCapture}>
    <output>{head.hidden ? "hidden" : "shown"}</output>
    <div data-testid="list" />
  </div>;
}

function scrollTo(top: number) {
  const list = screen.getByTestId("list");
  list.scrollTop = top;
  fireEvent.scroll(list);
  act(() => { vi.advanceTimersByTime(300); });
}

describe("useHideOnScroll", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("hides on the way down and returns on the way up or at the top", () => {
    render(<Probe list="a" />);
    scrollTo(120);
    expect(screen.getByRole("status")).toHaveTextContent("hidden");
    scrollTo(124);
    expect(screen.getByRole("status")).toHaveTextContent("hidden");
    scrollTo(80);
    expect(screen.getByRole("status")).toHaveTextContent("shown");
    scrollTo(300);
    scrollTo(0);
    expect(screen.getByRole("status")).toHaveTextContent("shown");
  });

  it("ignores the jump the list makes right after the head hides", () => {
    render(<Probe list="a" />);
    const list = screen.getByTestId("list");
    list.scrollTop = 500;
    fireEvent.scroll(list);
    list.scrollTop = 400;
    fireEvent.scroll(list);
    expect(screen.getByRole("status")).toHaveTextContent("hidden");
  });

  it("does not measure a new list from where the previous one was left", () => {
    const view = render(<Probe list="a" />);
    scrollTo(500);
    view.rerender(<Probe list="b" />);
    scrollTo(60);
    expect(screen.getByRole("status")).toHaveTextContent("hidden");
  });

  it("shows the head again for another list", () => {
    const view = render(<Probe list="a" />);
    scrollTo(120);
    view.rerender(<Probe list="b" />);
    expect(screen.getByRole("status")).toHaveTextContent("shown");
  });
});
