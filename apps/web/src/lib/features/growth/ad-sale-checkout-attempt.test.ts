import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAdSaleCheckoutAttempt, getAdSaleCheckoutAttempt } from "./ad-sale-checkout-attempt";

describe("ad sale checkout attempt", () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.setItem("selected-workspace-id", "workspace-1");
  });

  it("reuses the key after a timeout and a page reload, then clears it after success", async () => {
    const key = getAdSaleCheckoutAttempt();
    expect(getAdSaleCheckoutAttempt()).toBe(key);
    vi.resetModules();
    const reloaded = await import("./ad-sale-checkout-attempt");
    expect(reloaded.getAdSaleCheckoutAttempt()).toBe(key);
    clearAdSaleCheckoutAttempt(key);
    expect(getAdSaleCheckoutAttempt()).not.toBe(key);
  });

  it("isolates attempts by workspace and does not clear a newer key", () => {
    const first = getAdSaleCheckoutAttempt();
    localStorage.setItem("selected-workspace-id", "workspace-2");
    const second = getAdSaleCheckoutAttempt();
    expect(second).not.toBe(first);
    clearAdSaleCheckoutAttempt(first);
    expect(getAdSaleCheckoutAttempt()).toBe(second);
  });
});
