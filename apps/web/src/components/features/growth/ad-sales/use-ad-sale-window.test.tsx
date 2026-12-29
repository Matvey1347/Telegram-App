import type { ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { workspaceJobKeys } from "@/lib/query-keys";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { useAdSaleCheckout } from "./use-ad-sale-window";

const { checkout, pushToast, jobs } = vi.hoisted(() => ({ checkout: vi.fn(), pushToast: vi.fn(), jobs: { track: vi.fn(), retry: vi.fn() } }));
vi.mock("@/providers/workspace-jobs-provider", () => ({ useWorkspaceJobs: () => jobs }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast }) }));
vi.mock("@/lib/api", async original => ({ ...await original<typeof import("@/lib/api")>(), telegramAdSalesApi: { checkoutSaleJob: checkout } }));

const payload = { advertiserName: "Client", origin: "DIRECT", financeSkipped: true, paymentCurrency: "UAH", placements: [] };
const job = (more: object = {}) => ({ id: "job-1", status: "QUEUED", canRetry: false, progress: { total: 2 }, ...more });
const created = { sale: { id: "sale-1", placements: [] }, job: job(), result: null, replayed: false };

let invalidate: ReturnType<typeof vi.spyOn>;
/** Sends one sale from the window; answers with the error it was refused with, if any. */
async function submit(design: "v2" | "classic", more: object = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  invalidate = vi.spyOn(client, "invalidateQueries");
  const { result } = renderHook(() => useAdSaleCheckout(null), { wrapper: ({ children }: { children: ReactNode }) =>
    <AppearanceProvider initialAppearance={{ design, theme: "light" }}><QueryClientProvider client={client}>{children}</QueryClientProvider></AppearanceProvider> });
  let refused: unknown;
  await act(async () => { await result.current.submitAdSale({ ...payload, ...more } as never).catch(error => { refused = error; }); });
  return refused;
}

beforeEach(() => { checkout.mockReset(); pushToast.mockReset(); jobs.track.mockReset(); jobs.retry.mockReset().mockResolvedValue({}); sessionStorage.clear(); localStorage.clear(); });

it.each([true, undefined])("asks the server to refuse a repeat only when the window does (%s)", async rejectReplay => {
  checkout.mockResolvedValue(created);
  expect(await submit("v2", { rejectReplay })).toBeUndefined();
  expect(checkout).toHaveBeenCalledOnce();
  expect(checkout.mock.calls[0][0].rejectReplay).toBe(rejectReplay);
});

it("is done as soon as the sale is saved, and hands its posts to the job layer", async () => {
  checkout.mockResolvedValue(created);
  expect(await submit("v2")).toBeUndefined();
  expect(jobs.track.mock.calls).toEqual([[created.job]]);
  expect(jobs.retry).not.toHaveBeenCalled();
  expect(pushToast.mock.calls).toEqual([["Client: sale created.", "success"]]);
});

it.each([["a sale without posts", job({ progress: { total: 0 } })], ["a sale older than the kept jobs", null]])("follows no job of %s", async (_, none) => {
  checkout.mockResolvedValue({ ...created, job: none });
  expect(await submit("v2")).toBeUndefined();
  expect(jobs.track).not.toHaveBeenCalled();
});

it("does not follow a job in the workspace the seller has gone to", async () => {
  checkout.mockImplementation(async () => { localStorage.setItem("selected-workspace-id", "workspace-b"); return created; });
  expect(await submit("v2")).toBeUndefined();
  expect(jobs.track).not.toHaveBeenCalled();
});

// #272: the answer was lost, the job ended without the post, and the same sale is sent again to finish it.
const at = "2026-06-16T14:00:00.000Z";
const withPost = { placements: [{ channelId: "c1", scheduledAt: at, timezone: "UTC", managedPostDraft: { text: "Ad" } }] };
const repeated = (status: string, canRetry: boolean, placement = "RESERVED") => ({ job: job({ status, canRetry }), result: null, replayed: true,
  sale: { id: "sale-1", placements: [{ telegramChannelId: "c1", scheduledAt: at, status: placement }] } });
const attemptKept = () => sessionStorage.getItem("telegram-ad-sale:checkout-attempt:default") !== null;

it("retries the failed job of a repeated sale", async () => {
  checkout.mockResolvedValue(repeated("PARTIAL", true));
  expect(await submit("v2", withPost)).toBeUndefined();
  expect(jobs.retry.mock.calls).toEqual([["job-1"]]);
  expect(jobs.track).not.toHaveBeenCalled();
  expect(attemptKept()).toBe(false);
});

it.each([["its retry fails", "FAILED", true, undefined], ["it was cancelled", "CANCELLED", false, "AD_SALE_SAVED_WITHOUT_THIS_POST"]])("does not call the sale done without its post when %s", async (_, status, canRetry, code) => {
  checkout.mockResolvedValue(repeated(status, canRetry));
  jobs.retry.mockRejectedValue(new Error("Network Error"));
  const error = await submit("v2", withPost);
  expect(error).toBeInstanceOf(Error);
  expect((error as { code?: string }).code).toBe(code);
  expect(pushToast).not.toHaveBeenCalled();
  expect(invalidate).toHaveBeenCalledWith({ queryKey: workspaceJobKeys.active() });
  // With a new key the next press would make a second deal.
  expect(attemptKept()).toBe(true);
});

it("is done when the post was scheduled by hand after its job had failed", async () => {
  checkout.mockResolvedValue(repeated("FAILED", true, "SCHEDULED"));
  expect(await submit("v2", withPost)).toBeUndefined();
  expect(jobs.retry).not.toHaveBeenCalled();
});

it("looks for the job of a sale whose answer was lost", async () => {
  checkout.mockRejectedValue(new Error("Request timed out"));
  await submit("v2");
  expect(invalidate).toHaveBeenCalledWith({ queryKey: workspaceJobKeys.active() });
});

it.each([["v2", []], ["classic", [["The slot is taken", "error"]]]] as const)("the %s window shows a refused sale in %j alerts", async (design, alerts) => {
  checkout.mockRejectedValue(new Error("The slot is taken"));
  expect(await submit(design)).toMatchObject({ message: "The slot is taken" });
  expect(pushToast.mock.calls).toEqual(alerts);
});

// #9888: what is dropped here is lost without a word, and money that never came would be recorded.
it.each([["account-2", "account-2"], [undefined, null]])("sends a sale paid later with its expected account (%s) and no payment", async (accountId, expectedAccountId) => {
  checkout.mockResolvedValue(created);
  await submit("v2", { financeSkipped: false, paymentLater: true, accountId, paymentAmount: 400 });
  const request = checkout.mock.calls[0][0];
  expect(request).toMatchObject({ financeSkipped: false, paymentLater: true, expectedAccountId, idempotencyKey: expect.any(String) });
  expect(request.payment).toBeUndefined();
});

it("sends a sale paid at once with its payment, not as paid later", async () => {
  checkout.mockResolvedValue(created);
  const paidAt = "2026-06-15T10:00:00.000Z";
  await submit("v2", { financeSkipped: false, accountId: "account-1", paymentAmount: 400, paymentPaidAt: paidAt });
  const request = checkout.mock.calls[0][0];
  expect(request.payment).toMatchObject({ accountId: "account-1", amount: 400, currency: "UAH", paidAt });
  expect(request.paymentLater).toBeFalsy();
});

it("sends the client's link of every placement of a leads deal", async () => {
  checkout.mockResolvedValue(created);
  const placement = { channelId: "channel-1", scheduledAt: "2026-06-16T14:00:00.000Z", timezone: "UTC" };
  await submit("v2", { placements: [{ ...placement, advertiserLinkId: "link-1", promoId: "promo-1" }, placement] });
  expect(checkout.mock.calls[0][0].placements.map((item: { advertiserLinkId?: string }) => item.advertiserLinkId)).toEqual(["link-1", undefined]);
  expect(checkout.mock.calls[0][0].placements.map((item: { promoId?: string }) => item.promoId)).toEqual(["promo-1", undefined]);
});
