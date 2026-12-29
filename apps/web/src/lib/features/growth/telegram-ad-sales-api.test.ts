import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from "axios";
import { beforeEach, expect, it, vi } from "vitest";
import { getAdSaleCheckoutAttempt, isAdSaleCheckoutUncertain, markAdSaleCheckoutUncertain } from "./ad-sale-checkout-attempt";
import { createTelegramAdSalesApi } from "./telegram-ad-sales-api";

const post = vi.fn();
const api = createTelegramAdSalesApi({ api: { post } as never, getPaginated: vi.fn() as never, silentFeedbackConfig: {}, streamProgressAction: vi.fn() as never });
const failed = (status?: number, data: object = {}) => new AxiosError("Failed", undefined, {} as InternalAxiosRequestConfig, null,
  status ? { status, data } as AxiosResponse : undefined);

beforeEach(() => { sessionStorage.clear(); localStorage.clear(); post.mockReset().mockResolvedValue({ data: { job: null } }); });

it("sends the sale once, under the key of its attempt and within a minute", async () => {
  const key = getAdSaleCheckoutAttempt("workspace-a");
  await expect(api.checkoutSaleJob({} as never, "workspace-a")).resolves.toEqual({ job: null });
  expect(post.mock.calls).toEqual([["/telegram-ad-sales/checkout-jobs", {}, { timeout: 60_000, headers: { "Idempotency-Key": key, "X-Workspace-Id": "workspace-a" } }]]);
});

it("keeps the key of a sale whose answer did not come", async () => {
  const key = getAdSaleCheckoutAttempt();
  post.mockRejectedValue(failed());
  await expect(api.checkoutSaleJob({} as never)).rejects.toThrow("The sale may have been created");
  expect(isAdSaleCheckoutUncertain()).toBe(true);
  expect(getAdSaleCheckoutAttempt()).toBe(key);
});

it("gives the reason of a refusal and lets the sale be changed", async () => {
  post.mockRejectedValue(failed(400, { message: "The slot is taken", code: "BAD_REQUEST" }));
  await expect(api.checkoutSaleJob({} as never)).rejects.toMatchObject({ message: "The slot is taken", status: 400, code: "BAD_REQUEST" });
  expect(isAdSaleCheckoutUncertain()).toBe(false);
});

it.each([
  [500, undefined, undefined],
  [409, "AD_SALE_CHECKOUT_KEY_USED", "AD_SALE_CHECKOUT_KEY_USED"],
  [409, "AD_SALE_SAVED_WITHOUT_THIS_POST", "AD_SALE_SAVED_WITHOUT_THIS_POST"],
  // The job of the key was asked for with other answers, so the deal is there.
  [409, "WORKSPACE_JOB_IDEMPOTENCY_CONFLICT", "AD_SALE_CHECKOUT_KEY_USED"],
])("keeps the attempt when a deal may be there: %s %s", async (status, code, told) => {
  post.mockRejectedValue(failed(status, { message: "Refused", code }));
  await expect(api.checkoutSaleJob({} as never)).rejects.toMatchObject({ status, code: told });
  expect(isAdSaleCheckoutUncertain()).toBe(true);
});

it("a refusal in one workspace leaves the attempt of another as it was", async () => {
  localStorage.setItem("selected-workspace-id", "workspace-a");
  let reject!: (error: Error) => void;
  post.mockReturnValue(new Promise((_, fail) => { reject = fail; }));
  const request = api.checkoutSaleJob({} as never);
  expect(post.mock.calls[0][2].headers["X-Workspace-Id"]).toBe("workspace-a");
  localStorage.setItem("selected-workspace-id", "workspace-b");
  markAdSaleCheckoutUncertain();
  reject(failed(400, { message: "Invalid" }));
  await expect(request).rejects.toThrow("Invalid");
  expect(isAdSaleCheckoutUncertain("workspace-a")).toBe(false);
  expect(isAdSaleCheckoutUncertain()).toBe(true);
});
