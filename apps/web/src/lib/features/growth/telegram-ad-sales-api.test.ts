import { afterEach, expect, it, vi } from "vitest";
import { createTelegramAdSalesApi } from "./telegram-ad-sales-api";

afterEach(() => vi.useRealTimers());

it("times out a stalled checkout and aborts its request", async () => {
  vi.useFakeTimers();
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
});
