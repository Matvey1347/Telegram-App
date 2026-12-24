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
    expect(open).toHaveBeenCalledExactlyOnceWith("income");
    expect(state.replace).toHaveBeenCalledExactlyOnceWith("/finance?tab=all", { scroll: false });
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
