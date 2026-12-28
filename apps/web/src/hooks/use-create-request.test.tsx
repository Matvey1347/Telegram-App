import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useCreateRequest } from "./use-create-request";

const state = vi.hoisted(() => ({ search: "", replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: state.replace }),
  useSearchParams: () => new URLSearchParams(state.search),
}));

describe("useCreateRequest", () => {
  beforeEach(() => {
    state.replace.mockClear();
    window.history.replaceState(null, "", "/finance");
  });

  it("opens the window once and drops only its own parameter", () => {
    state.search = "tab=all&create-new=income";
    const open = vi.fn();
    const { rerender } = renderHook(() => useCreateRequest(["expense", "income"], open));
    rerender();
    expect(open).toHaveBeenCalledExactlyOnceWith("income", null);
    expect(state.replace).toHaveBeenCalledExactlyOnceWith("/finance?tab=all", { scroll: false });
  });

  it("passes a whole slot to the window and drops it from the address", () => {
    state.search = "tab=all&create-new=income&create-channel=city&create-at=2026-12-22T10%3A00%3A00.000Z";
    const open = vi.fn();
    renderHook(() => useCreateRequest(["income"], open));
    expect(open).toHaveBeenCalledExactlyOnceWith("income", { channelId: "city", at: "2026-12-22T10:00:00.000Z" });
    expect(state.replace).toHaveBeenCalledExactlyOnceWith("/finance?tab=all", { scroll: false });
  });

  it("passes a day without a channel or time and drops it from the address", () => {
    state.search = "tab=all&create-new=income&create-day=2026-12-26";
    const open = vi.fn();
    renderHook(() => useCreateRequest(["income"], open));
    expect(open).toHaveBeenCalledExactlyOnceWith("income", { channelId: null, day: "2026-12-26" });
    expect(state.replace).toHaveBeenCalledExactlyOnceWith("/finance?tab=all", { scroll: false });
  });

  it.each(["create-channel=city", "create-at=2026-12-22", "create-channel=city&create-at=soon", "create-day=", "create-day=soon", "create-day=2026-02-30"])("ignores half a slot: %s", (slot) => {
    state.search = `create-new=income&${slot}`;
    const open = vi.fn();
    renderHook(() => useCreateRequest(["income"], open));
    expect(open).toHaveBeenCalledExactlyOnceWith("income", null);
  });

  it("waits until the page is ready and ignores requests of other pages", () => {
    state.search = "create-new=sale";
    const open = vi.fn();
    const { rerender } = renderHook(({ ready }) => useCreateRequest(["sale"], open, ready), { initialProps: { ready: false } });
    expect(open).not.toHaveBeenCalled();
    rerender({ ready: true });
    expect(open).toHaveBeenCalledOnce();
    renderHook(() => useCreateRequest(["post"], open));
    expect(open).toHaveBeenCalledOnce();
  });
});
