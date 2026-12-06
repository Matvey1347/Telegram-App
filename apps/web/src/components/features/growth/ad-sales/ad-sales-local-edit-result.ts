import type {
  TelegramAdSale,
  TelegramAdSaleLocalEditReceipt,
  TelegramAdSaleLocalEditReceiptRequest,
} from "@telegram-system/shared";
import {
  descriptionBaseline,
  paymentNoteBaseline,
  samePaymentBaseline,
} from "./ad-sales-local-edit-input";

const instant = (v: unknown) => (typeof v === "string" ? Date.parse(v) : NaN);
const matches = (a: string, b: string) => Number.isFinite(instant(a)) && instant(a) === instant(b);
export function assertLocalEditReceipt(
  receipt: TelegramAdSaleLocalEditReceipt,
  saleId: string,
  command: TelegramAdSaleLocalEditReceiptRequest,
) {
  const requested = new Map(command.paymentNotes.map((item) => [item.paymentId, item]));
  if (
    !receipt?.id ||
    receipt.status !== "SUCCESS" ||
    receipt.saleId !== saleId ||
    receipt.clientCommandId !== command.clientCommandId ||
    !matches(receipt.expectedSaleUpdatedAt, command.expectedSaleUpdatedAt) ||
    !Number.isFinite(instant(receipt.resultSaleUpdatedAt)) ||
    instant(receipt.resultSaleUpdatedAt) < instant(receipt.expectedSaleUpdatedAt) ||
    !Number.isFinite(instant(receipt.acceptedAt)) ||
    receipt.metadataApplied !== Boolean(command.metadata) ||
    !Array.isArray(receipt.payments) ||
    receipt.payments.length !== requested.size ||
    new Set(receipt.payments.map((item) => item.paymentId)).size !== requested.size ||
    receipt.payments.some(
      (item) =>
        !requested.has(item.paymentId) ||
        !matches(item.expectedUpdatedAt, requested.get(item.paymentId)!.expectedUpdatedAt) ||
        !Number.isFinite(instant(item.resultUpdatedAt)) ||
        instant(item.resultUpdatedAt) < instant(item.expectedUpdatedAt),
    )
  )
    throw new Error("The saved receipt does not match the requested local edit.");
}
export function assertFreshLocalEdit(
  sale: TelegramAdSale,
  receipt: TelegramAdSaleLocalEditReceipt,
  command: TelegramAdSaleLocalEditReceiptRequest,
) {
  if (
    !Number.isFinite(instant(sale.updatedAt)) ||
    instant(sale.updatedAt) < instant(receipt.resultSaleUpdatedAt)
  )
    throw new Error("The latest deal version is unavailable.");
  if (command.metadata && matches(sale.updatedAt, receipt.resultSaleUpdatedAt)) {
    const actual = descriptionBaseline(sale);
    const expected = { ...command.metadata.expected, ...command.metadata.changes };
    if (JSON.stringify(actual) !== JSON.stringify(expected))
      throw new Error("The accepted deal metadata is unavailable.");
  }
  const rows = new Map((sale.payments ?? []).map((p) => [p.id, p]));
  for (const item of receipt.payments) {
    const payment = rows.get(item.paymentId),
      expected = command.paymentNotes.find((p) => p.paymentId === item.paymentId);
    if (
      !payment ||
      !expected ||
      !Number.isFinite(instant(payment.updatedAt)) ||
      instant(payment.updatedAt) < instant(item.resultUpdatedAt)
    )
      throw new Error("An accepted payment revision is unavailable.");
    if (
      matches(payment.updatedAt, item.resultUpdatedAt) &&
      (payment.status !== "ACTIVE" ||
        !samePaymentBaseline(paymentNoteBaseline(payment), {
          ...expected.expected,
          notes: expected.notes,
        }))
    )
      throw new Error("An accepted payment note or its financial baseline is unavailable.");
  }
}
