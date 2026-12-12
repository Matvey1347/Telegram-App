import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useAutoEmoji } from "@consumer-finance/web/lib/use-auto-emoji";

describe("useAutoEmoji", () => {
  it("follows the name until the user picks an icon, then never overwrites it", () => {
    const { result, rerender } = renderHook(
      ({ name }) => useAutoEmoji<string | null>(name, { auto: true, initial: "🏷️" }),
      { initialProps: { name: "" } },
    );
    expect(result.current[0]).toBe("🏷️");
    rerender({ name: "фруктики" });
    expect(result.current[0]).toBe("🍎");
    rerender({ name: "неизвестноеслово" });
    expect(result.current[0]).toBe("🏷️");
    act(() => result.current[1]("🎁"));
    rerender({ name: "кофе" });
    expect(result.current[0]).toBe("🎁");
  });
  it("keeps a deliberately removed icon removed", () => {
    const { result, rerender } = renderHook(
      ({ name }) => useAutoEmoji<string | null>(name, { auto: true, initial: "🏷️" }),
      { initialProps: { name: "" } },
    );
    act(() => result.current[1](null));
    rerender({ name: "кофе" });
    expect(result.current[0]).toBeNull();
  });
  it("does not touch the icon of an edited entity", () => {
    const { result } = renderHook(() =>
      useAutoEmoji<string | null>("фрукты", { auto: false, initial: "💼" }),
    );
    expect(result.current[0]).toBe("💼");
  });
});
