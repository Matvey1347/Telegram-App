import type { ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { AdSalePostFailure } from "@/lib/features/growth/ad-sale-checkout-attempt";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { useAdSaleCheckout } from "./use-ad-sale-window";

const { checkout, pushToast } = vi.hoisted(() => ({ checkout: vi.fn(), pushToast: vi.fn() }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast }) }));
vi.mock("@/lib/api", async original => ({ ...await original<typeof import("@/lib/api")>(), telegramAdSalesApi: { checkoutSaleWorkflow: checkout } }));

const payload = { advertiserName: "Client", origin: "DIRECT", financeSkipped: true, paymentCurrency: "UAH", placements: [] };
const created = { sale: { id: "sale-1", placements: [] }, failures: [], summary: { successful: 1, failed: 0, skipped: 0 } };

/** Sends one sale from the window; answers with the error it was refused with, if any. */
async function submit(design: "v2" | "classic", more: object = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { result } = renderHook(() => useAdSaleCheckout(null), { wrapper: ({ children }: { children: ReactNode }) =>
    <AppearanceProvider initialAppearance={{ design, theme: "light" }}><QueryClientProvider client={client}>{children}</QueryClientProvider></AppearanceProvider> });
  let refused: unknown;
  await act(async () => { await result.current.submitAdSale({ ...payload, ...more } as never).catch(error => { refused = error; }); });
  return refused;
}

beforeEach(() => { checkout.mockReset(); pushToast.mockReset(); sessionStorage.clear(); localStorage.clear(); });

it.each([true, undefined])("asks the server to refuse a repeat only when the window does (%s)", async rejectReplay => {
  checkout.mockResolvedValue(created);
  expect(await submit("v2", { rejectReplay })).toBeUndefined();
  expect(checkout).toHaveBeenCalledOnce();
  expect(checkout.mock.calls[0][0].rejectReplay).toBe(rejectReplay);
});

it("names the first failure of the post of a sale that is recorded", async () => {
  checkout.mockResolvedValue({ ...created, summary: { successful: 1, failed: 2, skipped: 0 },
    failures: [{ operation: "Post", message: "No right to post" }, { operation: "Link", message: "Second" }] });
  const refused = await submit("v2");
  expect(refused).toBeInstanceOf(AdSalePostFailure);
  expect(refused).toMatchObject({ reason: "No right to post" });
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
