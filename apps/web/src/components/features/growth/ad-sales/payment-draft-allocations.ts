import type { TelegramAdSale } from "@telegram-system/shared";
import { toNumber } from "@/lib/features/growth/telegram-ad-sales";
import type { PaymentDraft } from "./ad-sales-sale-detail-editors";

export function normalizedPaymentAllocations(payment: PaymentDraft) {
  return (payment.allocations ?? []).map(({ placementId, amount }) => ({ placementId, amount: toNumber(amount) })).filter(({ amount }) => amount > 0);
}

export function equalPaymentAllocations(payment: PaymentDraft, original: NonNullable<TelegramAdSale["payments"]>[number]) {
  const allocations = normalizedPaymentAllocations(payment);
  const prior = original.allocations ?? [];
  return allocations.length === prior.length && allocations.every((value) =>
    prior.some((entry) => entry.telegramAdSalePlacementId === value.placementId && toNumber(entry.amount) === value.amount),
  );
}
