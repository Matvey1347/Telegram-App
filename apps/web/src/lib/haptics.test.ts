import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { hapticTick } from "./haptics";

const reduced = (matches: boolean) =>
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches })));

beforeEach(() => reduced(false));
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

it("vibrates for 10 ms where the Vibration API exists", () => {
  const vibrate = vi.fn(() => true);
  vi.stubGlobal("navigator", { ...navigator, vibrate });
  hapticTick();
  expect(vibrate).toHaveBeenCalledWith(10);
  });

it("stays silent when the user prefers reduced motion", () => {
  reduced(true);
  const vibrate = vi.fn(() => true);
  vi.stubGlobal("navigator", { ...navigator, vibrate });
  hapticTick();
  expect(vibrate).not.toHaveBeenCalled();
});

it("does nothing without the Vibration API (iOS Safari) and adds no DOM", () => {
  vi.stubGlobal("navigator", { ...navigator, vibrate: undefined });
  const before = document.body.innerHTML;
  expect(() => hapticTick()).not.toThrow();
  expect(document.body.innerHTML).toBe(before);
});

it("never throws when the platform refuses", () => {
  vi.stubGlobal("navigator", { ...navigator, vibrate: () => { throw new Error("blocked"); } });
  expect(() => hapticTick()).not.toThrow();
});
