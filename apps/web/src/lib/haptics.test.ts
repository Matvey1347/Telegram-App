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
  expect(document.querySelector("input[switch]")).toBeNull();
});

it("stays silent when the user prefers reduced motion", () => {
  reduced(true);
  const vibrate = vi.fn(() => true);
  vi.stubGlobal("navigator", { ...navigator, vibrate });
  hapticTick();
  expect(vibrate).not.toHaveBeenCalled();
});

it("falls back to a transient hidden switch label click without vibrate (iOS)", () => {
  vi.stubGlobal("navigator", { ...navigator, vibrate: undefined });
  const click = vi.spyOn(HTMLLabelElement.prototype, "click").mockImplementation(() => undefined);
  hapticTick();
  expect(click).toHaveBeenCalledTimes(1);
  expect(document.querySelector("label")).toBeNull();
});

it("never throws when the platform refuses", () => {
  vi.stubGlobal("navigator", { ...navigator, vibrate: () => { throw new Error("blocked"); } });
  expect(() => hapticTick()).not.toThrow();
});
