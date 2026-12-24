import { localDateTimeInputToIso } from "@/components/ui/time-input";

export type PayLeadsCounts = Record<string, string>;

export function payLeadsSummary(unitPrice: string, counts: PayLeadsCounts) {
  const price = Number(unitPrice.replace(",", "."));
  const priceCents = Math.round(price * 100);
  const priceOk =
    Number.isFinite(price) && price > 0 && Math.abs(price * 100 - priceCents) < 1e-6;
  const rows: { saleId: string; count: number }[] = [];
  let badCount = false;
  for (const [saleId, raw] of Object.entries(counts)) {
    if (raw.trim() === "") continue;
    const count = Number(raw);
    if (Number.isInteger(count) && count > 0 && count <= 2147483647) rows.push({ saleId, count });
    else badCount = true;
  }
  const quantity = rows.reduce((sum, row) => sum + row.count, 0);
  const totalCents = priceOk ? priceCents * quantity : 0;
  return {
    rows,
    quantity,
    totalCents,
    total: (totalCents / 100).toFixed(2),
    invalid: !priceOk || badCount || rows.length === 0 || rows.length > 100 || !Number.isSafeInteger(totalCents),
  };
}

export function buildPayLeadsPayload(input: {
  accountId: string;
  currency: string;
  paidAt: string;
  unitPrice: string;
  counts: PayLeadsCounts;
  idempotencyKey?: string;
}) {
  return {
    ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
    accountId: input.accountId,
    currency: input.currency,
    paidAt: input.paidAt,
    unitPrice: Number(input.unitPrice.replace(",", ".")),
    sales: payLeadsSummary(input.unitPrice, input.counts).rows,
  };
}

/** A leads deal that is still owed money (nothing or only part of it received). */
export function isUnpaidLeadsDeal(sale: { dealKind?: string | null; status?: string | null; totalPaidAmount?: string | null; outstandingAmount?: string | null }) {
  return sale.dealKind === "LEADS" && sale.status !== "CANCELLED" &&
    (!(Number(sale.totalPaidAmount || 0) > 0) || Number(sale.outstandingAmount || 0) > 0);
}

type LeadsDeal = { totalPaidAmount?: string | null; outstandingAmount?: string | null; leadUnitPrice?: string | null; leadCount?: number | null };

/** Leads the client still owes for: all agreed ones, or the rest of a partly paid deal; 0 when nothing is owed or agreed. */
export function remainingLeads(sale: LeadsDeal) {
  const agreed = sale.leadCount ?? 0;
  if (!(Number(sale.totalPaidAmount || 0) > 0)) return agreed;
  const price = Number(sale.leadUnitPrice || 0), owed = Number(sale.outstandingAmount || 0);
  return price > 0 && owed > 0 ? Math.min(Math.max(1, Math.round(owed / price)), agreed || Infinity) : 0;
}

/** Two forms with the same fingerprint ask for the same receipts, however they were typed. */
export function payLeadsFingerprint(accountId: string, currency: string, unitPrice: string, counts: PayLeadsCounts) {
  const rows = payLeadsSummary(unitPrice, counts).rows.map(row => [row.saleId, row.count] as const).sort(([a], [b]) => a < b ? -1 : 1);
  return JSON.stringify([accountId, currency, Number(unitPrice.replace(",", ".")), rows]);
}

const pad = (value: number) => String(value).padStart(2, "0");
export const localDateKey = (now: Date) =>
  `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
export const localTimeKey = (now: Date) => `${pad(now.getHours())}:${pad(now.getMinutes())}`;

/**
 * Payment instant for the optional date fields: no date means "now", a date without a
 * time takes the current time of day, an unparsable time returns null.
 */
export function resolvePaidAt(date: string, time: string, now: Date = new Date()): string | null {
  const day = date.trim();
  if (!day) return now.toISOString();
  return localDateTimeInputToIso(day, time.trim() || localTimeKey(now));
}
