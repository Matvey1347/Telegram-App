import { expect, it } from "vitest";
import { adSaleCheckoutPayment } from "./ad-sale-checkout-payment";

const paid = { financeSkipped: false, accountId: "account-1", paymentAmount: 400, paymentPaidAt: "2026-06-15T10:00:00.000Z", paymentCurrency: "UAH" };

it("sends a payment only for a sale paid now", () => {
  expect(adSaleCheckoutPayment(paid, "key")).toEqual({ financeSkipped: false,
    payment: { accountId: "account-1", amount: 400, currency: "UAH", paidAt: "2026-06-15T10:00:00.000Z", idempotencyKey: "key" } });
  expect(adSaleCheckoutPayment({ ...paid, financeSkipped: true }, "key")).toEqual({ financeSkipped: true, idempotencyKey: "key" });
});

it("sends a sale paid later with no payment, under its own key, with the account the money is expected on", () => {
  const later = adSaleCheckoutPayment({ ...paid, paymentLater: true, accountId: "account-2", paymentPaidAt: undefined }, "key");
  expect(later).toEqual({ financeSkipped: false, paymentLater: true, expectedAccountId: "account-2", idempotencyKey: "key" });
  expect(adSaleCheckoutPayment({ ...paid, paymentLater: true, accountId: undefined }, "key")).toMatchObject({ expectedAccountId: null });
  expect(later.payment).toBeUndefined();
});
