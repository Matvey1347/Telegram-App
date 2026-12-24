import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAdSaleCheckoutAttempt, getAdSaleCheckoutAttempt, getAdSaleCheckoutAttemptContext, markAdSaleCheckoutUncertain, clearAdSaleCheckoutUncertainty, isAdSaleCheckoutUncertain, startDifferentAdSaleAttempt } from "./ad-sale-checkout-attempt";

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

  it("keeps workspace B protected when workspace A completes after a switch", () => {
    const first = getAdSaleCheckoutAttempt();
    const scopeA = markAdSaleCheckoutUncertain();
    localStorage.setItem("selected-workspace-id", "workspace-2");
    getAdSaleCheckoutAttempt();
    markAdSaleCheckoutUncertain();
    clearAdSaleCheckoutUncertainty(scopeA);
    expect(isAdSaleCheckoutUncertain()).toBe(true);
    clearAdSaleCheckoutAttempt(first, scopeA.workspaceId);
    expect(isAdSaleCheckoutUncertain()).toBe(true);
    localStorage.setItem("selected-workspace-id", "workspace-1");
    expect(getAdSaleCheckoutAttempt()).not.toBe(first);
    expect(isAdSaleCheckoutUncertain()).toBe(false);
  });

  it("keeps the original workspace attempt when selection changes before checkout starts", () => {
    const first = getAdSaleCheckoutAttempt();
    localStorage.setItem("selected-workspace-id", "workspace-2");
    const second = getAdSaleCheckoutAttempt();
    const attempt = getAdSaleCheckoutAttemptContext("workspace-1");
    expect(attempt.key).toBe(first);
    expect(markAdSaleCheckoutUncertain("workspace-1")).toEqual(attempt);
    clearAdSaleCheckoutAttempt(first, attempt.workspaceId);
    expect(getAdSaleCheckoutAttempt()).toBe(second);
    localStorage.setItem("selected-workspace-id", "workspace-1");
    expect(getAdSaleCheckoutAttempt()).not.toBe(first);
  });

  it("preserves the uncertain key when the user explicitly starts a different sale", () => {
    const first = getAdSaleCheckoutAttempt();
    markAdSaleCheckoutUncertain();
    startDifferentAdSaleAttempt();
    expect(isAdSaleCheckoutUncertain()).toBe(false);
    expect(getAdSaleCheckoutAttempt()).not.toBe(first);
    expect(sessionStorage.getItem(`telegram-ad-sale:checkout-attempt:workspace-1:unresolved:${first}`)).toBe("true");
  });
});
