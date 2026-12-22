import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SUCCESS_DISMISS_MS, useOperationEntries } from "@/providers/use-operation-entries";

afterEach(() => vi.useRealTimers());

it("keeps progress across loading updates and dismisses after success", () => {
  vi.useFakeTimers();
  const { result } = renderHook(() => useOperationEntries("en"));
  act(() => result.current.transitionOperation("a", "loading", { message: "Go", current: 1, total: 4 }));
  act(() => result.current.transitionOperation("a", "loading", { title: "T" }));
  expect(result.current.entries[0]).toMatchObject({ title: "T", progress: { current: 1, total: 4 } });
  expect(vi.getTimerCount()).toBe(0);

  act(() => result.current.transitionOperation("a", "success", {}));
  expect(vi.getTimerCount()).toBe(1);
  act(() => vi.advanceTimersByTime(SUCCESS_DISMISS_MS));
  expect(result.current.entries).toHaveLength(0);
});

it("clears pending timers on unmount and on clearPending (as before the extraction)", () => {
  vi.useFakeTimers();
  const { result, rerender, unmount } = renderHook(({ l }) => useOperationEntries(l), {
    initialProps: { l: "en" },
  });
  act(() => result.current.transitionOperation("a", "error", { message: "Bad" }));
  expect(vi.getTimerCount()).toBe(1);
  act(() => result.current.clearPending());
  expect(vi.getTimerCount()).toBe(0);
  act(() => result.current.transitionOperation("b", "error", { message: "Bad" }));
  rerender({ l: "ru" });
  expect(vi.getTimerCount()).toBe(1);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});
