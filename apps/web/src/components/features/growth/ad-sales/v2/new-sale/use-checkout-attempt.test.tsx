import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { AD_SALE_CHECKOUT_KEY_USED } from "@telegram-system/shared";
import { getAdSaleCheckoutAttempt, isAdSaleCheckoutUncertain, markAdSaleCheckoutUncertain, rememberAdSaleCheckoutDrafts } from "@/lib/features/growth/ad-sale-checkout-attempt";
import { TestI18nProvider } from "@/test/render-with-i18n";
import { useCheckoutAttempt } from "./use-checkout-attempt";

const { findCheckoutAttempt, push, pushToast } = vi.hoisted(() => ({ findCheckoutAttempt: vi.fn(), push: vi.fn(), pushToast: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => "/ad-sales/sales" }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast }) }));
vi.mock("@/lib/api", () => ({ telegramAdSalesApi: { findCheckoutAttempt } }));

const payload = {} as never;
const refusal = (code: string) => Object.assign(new Error("Refused"), { code });
/** What the request does: it marks the attempt before it leaves and a lost answer keeps the mark. */
const sending = (outcome: () => unknown) => vi.fn(async () => { markAdSaleCheckoutUncertain(); return await outcome() as never; });
const lost = () => { throw new Error("Failed to fetch"); };
const mount = (onSubmit: ReturnType<typeof sending>) =>
  renderHook(() => useCheckoutAttempt({ open: true, onSubmit }), { wrapper: TestI18nProvider }).result;

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  localStorage.setItem("selected-workspace-id", "workspace-1");
  findCheckoutAttempt.mockReset(); push.mockReset(); pushToast.mockReset();
});

it("opens the deal that was recorded although its answer was lost, and the next sale gets a key of its own", async () => {
  const key = getAdSaleCheckoutAttempt(), result = mount(sending(lost));
  findCheckoutAttempt.mockResolvedValue({ saleId: "sale-1" });
  await act(async () => { expect(await result.current.onSubmit(payload)).toEqual({ sale: { id: "sale-1" } }); });
  expect(findCheckoutAttempt).toHaveBeenCalledWith(key, "workspace-1");
  expect(push).toHaveBeenCalledWith("/ad-sales/sales?saleId=sale-1");
  expect(pushToast.mock.calls).toEqual([["The deal is recorded.", "success"]]);
  expect(getAdSaleCheckoutAttempt()).not.toBe(key);
});

it("lets the sale that was not recorded go again under the same key", async () => {
  const keys: string[] = [], key = getAdSaleCheckoutAttempt();
  let answers = false;
  const result = mount(sending(() => { keys.push(getAdSaleCheckoutAttempt()); return answers ? { sale: { id: "sale-1" } } : lost(); }));
  findCheckoutAttempt.mockResolvedValue({ saleId: null });
  await act(async () => { await expect(result.current.onSubmit(payload)).rejects.toThrow("the deal was not recorded"); });
  expect(isAdSaleCheckoutUncertain()).toBe(false);
  answers = true;
  await act(async () => { await result.current.onSubmit(payload); });
  expect(keys).toEqual([key, key]);
});

it("shows the reason of a refusal that came inside the answer and does not block the next try", async () => {
  const result = mount(sending(() => { throw refusal("BAD_REQUEST"); }));
  findCheckoutAttempt.mockResolvedValue({ saleId: null });
  await act(async () => { await expect(result.current.onSubmit(payload)).rejects.toThrow("Refused"); });
  expect(isAdSaleCheckoutUncertain()).toBe(false);
});

it("sends nothing while the server cannot say what became of the first try", async () => {
  const send = sending(lost), result = mount(send);
  findCheckoutAttempt.mockRejectedValue(new Error("Network Error"));
  await act(async () => { await expect(result.current.onSubmit(payload)).rejects.toThrow("The server did not answer"); });
  await act(async () => { await expect(result.current.onSubmit(payload)).rejects.toThrow("The server did not answer"); });
  expect(send).toHaveBeenCalledOnce();
  // The server is back: the first try did get through, so it is shown instead of being sent again.
  result.current.draftIdsRef.current = ["draft-1"];
  rememberAdSaleCheckoutDrafts(["draft-1"]);
  findCheckoutAttempt.mockResolvedValue({ saleId: "sale-1" });
  await act(async () => { await result.current.onSubmit(payload); });
  expect(send).toHaveBeenCalledOnce();
  expect(push).toHaveBeenCalledWith("/ad-sales/sales?saleId=sale-1");
});

it("asks about an earlier attempt when the window opens", async () => {
  markAdSaleCheckoutUncertain(); rememberAdSaleCheckoutDrafts(["draft-1"]);
  findCheckoutAttempt.mockResolvedValue({ saleId: "sale-1" });
  const result = mount(sending(lost));
  await waitFor(() => expect(result.current.recorded).toEqual({ saleId: "sale-1", draftIds: ["draft-1"] }));
  expect(isAdSaleCheckoutUncertain()).toBe(false);
  expect(push).not.toHaveBeenCalled();
});

it("keeps the changed form when the deal was already recorded with the earlier answers", async () => {
  const result = mount(sending(() => { throw refusal(AD_SALE_CHECKOUT_KEY_USED); }));
  findCheckoutAttempt.mockResolvedValue({ saleId: "sale-1" });
  await act(async () => { await expect(result.current.onSubmit(payload)).rejects.toThrow("already recorded with the earlier answers"); });
  expect(result.current.recorded).toEqual({ saleId: "sale-1", draftIds: [] });
  expect(push).not.toHaveBeenCalled();
});
