import { describe, expect, it } from "vitest";
import { chatViewportGeometry } from "./chat-viewport";

describe("chat viewport geometry", () => {
  it("uses the visible bottom edge and removes the safe area while the keyboard is open", () => {
    expect(chatViewportGeometry(844, 844, 0, 844, 844)).toEqual({ bottom: 0, keyboard: false });
    expect(chatViewportGeometry(844, 500, 20, 844, 844)).toEqual({ bottom: 324, keyboard: true });
    expect(chatViewportGeometry(500, 500, 0, 844, 844)).toEqual({ bottom: 0, keyboard: true });
  });

  it("handles rotation and keyboard dismissal without retaining an old offset", () => {
    expect(chatViewportGeometry(390, 390, 0, 390, 390)).toEqual({ bottom: 0, keyboard: false });
    expect(chatViewportGeometry(390, 250, 0, 390, 390)).toEqual({ bottom: 140, keyboard: true });
    expect(chatViewportGeometry(390, 390, 0, 390, 390)).toEqual({ bottom: 0, keyboard: false });
  });
});
