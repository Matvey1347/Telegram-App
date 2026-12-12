import { describe, expect, it } from "vitest";
import { dragIntent, swipeOutcome } from "./swipe-gesture";

describe("swipe gesture", () => {
  it("waits for a clear direction and lets vertical movement scroll", () => {
    expect(dragIntent(4, 3)).toBeUndefined();
    expect(dragIntent(-30, 4)).toBe("swipe");
    expect(dragIntent(-12, 20)).toBe("scroll");
  });
  it("opens after a short pull, closes after a tiny one and archives after a long one", () => {
    expect(swipeOutcome(-20, 192, 360)).toBe("close");
    expect(swipeOutcome(-120, 192, 360)).toBe("open");
    expect(swipeOutcome(-340, 192, 360)).toBe("full");
    expect(swipeOutcome(-340, 192, 800)).toBe("open");
  });
});
