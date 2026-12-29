import type { TelegramAdSaleCheckoutRequest } from "@telegram-system/shared";
import type { AdSaleModalProps } from "./ad-sale-modal-types";

type Answers = Pick<Parameters<AdSaleModalProps["onSubmit"]>[0],
  "financeSkipped" | "paymentLater" | "accountId" | "paymentAmount" | "paymentPaidAt" | "paymentCurrency">;

/** What the checkout says about the money: paid now, free, or paid later. Only a sale paid now carries a payment;
 *  the other two are repeated by the key of the sale itself. */
export function adSaleCheckoutPayment(answers: Answers, idempotencyKey: string):
  Pick<TelegramAdSaleCheckoutRequest, "financeSkipped" | "paymentLater" | "expectedAccountId" | "idempotencyKey" | "payment"> {
  if (answers.financeSkipped) return { financeSkipped: true, idempotencyKey };
  if (answers.paymentLater) return { financeSkipped: false, paymentLater: true, expectedAccountId: answers.accountId ?? null, idempotencyKey };
  return {
    financeSkipped: false,
    payment: { accountId: answers.accountId!, amount: answers.paymentAmount!, currency: answers.paymentCurrency, paidAt: answers.paymentPaidAt!, idempotencyKey },
  };
}
