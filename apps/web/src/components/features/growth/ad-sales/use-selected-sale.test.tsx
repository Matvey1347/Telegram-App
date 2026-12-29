import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useSelectedSale } from "./use-selected-sale";

const address = vi.hoisted(() => ({ search: "", replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/ad-sales/sales", useRouter: () => ({ replace: address.replace }), useSearchParams: () => new URLSearchParams(address.search),
}));
beforeEach(() => {
  address.search = "";
  address.replace.mockReset().mockImplementation((url: string) => { address.search = url.split("?")[1] ?? ""; });
});

it("opens the deal of a link that arrives while the page is already open, also the same one again", () => {
  const { result, rerender } = renderHook(() => useSelectedSale());
  const follow = (search: string) => { address.search = search; rerender(); };
  expect(result.current[0]).toBeNull();
  follow("page=2&saleId=sale-1");
  expect(result.current[0]).toBe("sale-1");
  act(() => result.current[1](null));
  rerender();
  expect(result.current[0]).toBeNull();
  expect(address.search).toBe("page=2");
  follow("saleId=sale-1");
  expect(result.current[0]).toBe("sale-1");
  follow("saleId=sale-2");
  expect(result.current[0]).toBe("sale-2");
});

it("opens a deal from the list without touching the address", () => {
  const { result } = renderHook(() => useSelectedSale());
  act(() => result.current[1]("sale-3"));
  expect(result.current[0]).toBe("sale-3");
  expect(address.replace).not.toHaveBeenCalled();
});
