import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppDesign } from "@/lib/appearance";
import { useDesignIcons } from "./use-design-icons";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const [BLUE, GREEN] = ["/brand/nexeloq-icon-v2-192.png", "/brand/v2/app-icon-192.png"];
const head = (href: string) => {
  document.head.innerHTML = `<link rel="icon" href="${href}">`;
};

describe("icons after a design switch without a reload", () => {
  beforeEach(() => router.refresh.mockClear());
  afterEach(() => {
    document.head.innerHTML = "";
  });

  it("asks for the head again in both directions, once per switch", () => {
    head(BLUE);
    const { rerender } = renderHook(({ design }: { design: AppDesign }) => useDesignIcons(design), { initialProps: { design: "classic" } });
    expect(router.refresh).not.toHaveBeenCalled();

    rerender({ design: "v2" });
    expect(router.refresh).toHaveBeenCalledTimes(1);
    head(GREEN);
    rerender({ design: "v2" });
    expect(router.refresh).toHaveBeenCalledTimes(1);

    rerender({ design: "classic" });
    expect(router.refresh).toHaveBeenCalledTimes(2);
  });

  it("also corrects a page rendered from a stale cookie", () => {
    head(BLUE);
    renderHook(() => useDesignIcons("v2"));
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });
});
