import { afterEach, expect, it, vi } from "vitest";
import { createTelegramAdSalesApi } from "./telegram-ad-sales-api";
import { getAdSaleCheckoutAttempt, isAdSaleCheckoutUncertain } from "./ad-sale-checkout-attempt";
import { ApiStreamError } from "../../http/api-progress";

afterEach(() => vi.useRealTimers());

it("times out a stalled checkout and aborts its request", async () => {
  vi.useFakeTimers();
  sessionStorage.clear();
  const key = getAdSaleCheckoutAttempt();
  let signal: AbortSignal | undefined;
  const streamProgressAction = vi.fn((_path, _payload, _progress, options) => {
    signal = options?.signal;
    return new Promise(() => {});
  });
  const api = createTelegramAdSalesApi({
    api: {} as never,
    getPaginated: vi.fn() as never,
    silentFeedbackConfig: {},
    streamProgressAction: streamProgressAction as never,
  });
  const checkout = api.checkoutSaleWorkflow({} as never, () => undefined);
  const outcome = expect(checkout).rejects.toThrow("Request timed out");
  await vi.advanceTimersByTimeAsync(60_000);
  await outcome;
  expect(signal?.aborted).toBe(true);
  expect(isAdSaleCheckoutUncertain()).toBe(true);
  expect(getAdSaleCheckoutAttempt()).toBe(key);
  expect(streamProgressAction).toHaveBeenCalledOnce();
});

it("keeps validation failures retryable", async () => {
  sessionStorage.clear();
  const api = createTelegramAdSalesApi({
    api: {} as never,
    getPaginated: vi.fn() as never,
    silentFeedbackConfig: {},
    streamProgressAction: vi.fn().mockRejectedValue(new ApiStreamError("Invalid", { status: 400 })) as never,
  });
  await expect(api.checkoutSaleWorkflow({} as never, () => undefined)).rejects.toThrow("Invalid");
  expect(isAdSaleCheckoutUncertain()).toBe(false);
});

it.each([
  new ApiStreamError("Failed", { status: 500 }),
  new ApiStreamError("Failed after creating the sale", { status: 400, afterProgress: true }),
  new ApiStreamError("Key used", { status: 409, code: "AD_SALE_CHECKOUT_KEY_USED" }),
])("keeps uncertain outcomes recoverable", async error => {
  sessionStorage.clear();
  const api = createTelegramAdSalesApi({ api: {} as never, getPaginated: vi.fn() as never,
    silentFeedbackConfig: {}, streamProgressAction: vi.fn().mockRejectedValue(error) as never });
  await expect(api.checkoutSaleWorkflow({} as never, () => undefined)).rejects.toThrow();
  expect(isAdSaleCheckoutUncertain()).toBe(true);
});

it("keeps the original workspace header and signal when the workspace changes", async () => {
  sessionStorage.clear();
  localStorage.setItem("selected-workspace-id", "workspace-a");
  let reject!: (error: Error) => void;
  const streamProgressAction = vi.fn((_path: string, _payload: unknown, _progress: unknown, _options: unknown) =>
    new Promise((_, fail) => { reject = fail; }));
  const api = createTelegramAdSalesApi({ api: {} as never, getPaginated: vi.fn() as never,
    silentFeedbackConfig: {}, streamProgressAction: streamProgressAction as never });
  const request = api.checkoutSaleWorkflow({} as never, () => undefined);
  const options = streamProgressAction.mock.calls[0][3] as { headers: Record<string, string>; signal: AbortSignal };
  expect(options.headers["X-Workspace-Id"]).toBe("workspace-a");
  expect(options.signal).toBeInstanceOf(AbortSignal);
  localStorage.setItem("selected-workspace-id", "workspace-b");
  getAdSaleCheckoutAttempt();
  const { markAdSaleCheckoutUncertain } = await import("./ad-sale-checkout-attempt");
  markAdSaleCheckoutUncertain();
  reject(new ApiStreamError("Invalid", { status: 400 }));
  await expect(request).rejects.toThrow("Invalid");
  expect(isAdSaleCheckoutUncertain()).toBe(true);
  localStorage.removeItem("selected-workspace-id");
});
