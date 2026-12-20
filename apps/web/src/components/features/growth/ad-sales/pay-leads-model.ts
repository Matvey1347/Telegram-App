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
}) {
  return {
    accountId: input.accountId,
    currency: input.currency,
    paidAt: input.paidAt,
    unitPrice: Number(input.unitPrice.replace(",", ".")),
    sales: payLeadsSummary(input.unitPrice, input.counts).rows,
  };
}
