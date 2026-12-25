export type InvestmentTransactionRow = {
  workspaceMemberId: string;
  amount: unknown;
  currency: string | null;
  amountInPrimaryCurrency: unknown;
  movementType: string | null;
};

export type MemberInvestmentTotals = {
  total: number;
  count: number;
  byCurrency: Map<string, { amount: number; primary: number }>;
};

/** Groups investment rows per member: withdrawals subtract, currencies are upper-cased. */
export function aggregateInvestmentsByMember(
  investments: readonly InvestmentTransactionRow[],
): Map<string, MemberInvestmentTotals> {
  const byMember = new Map<string, MemberInvestmentTotals>();
  for (const tx of investments) {
    const prev = byMember.get(tx.workspaceMemberId) ?? {
      total: 0,
      count: 0,
      byCurrency: new Map(),
    };
    const direction = tx.movementType === 'WITHDRAWAL' ? -1 : 1;
    const primary = Number(tx.amountInPrimaryCurrency ?? 0) * direction;
    const currency = String(tx.currency || '').toUpperCase();
    const byCurrency = prev.byCurrency.get(currency) ?? {
      amount: 0,
      primary: 0,
    };
    byCurrency.amount += Number(tx.amount ?? 0) * direction;
    byCurrency.primary += primary;
    prev.byCurrency.set(currency, byCurrency);
    prev.total += primary;
    prev.count += 1;
    byMember.set(tx.workspaceMemberId, prev);
  }
  return byMember;
}

/** Sum of totals over members that are visible. */
export function visibleInvestmentTotal(
  byMember: ReadonlyMap<string, MemberInvestmentTotals>,
  visibleMemberIds: ReadonlySet<string>,
): number {
  let sum = 0;
  for (const [memberId, item] of byMember) {
    if (visibleMemberIds.has(memberId)) sum += item.total;
  }
  return sum;
}

/** The member's largest currency by its value in the primary one. */
export function investmentCurrencyDisplay(totals?: MemberInvestmentTotals) {
  if (!totals) return null;
  return (
    [...totals.byCurrency.entries()]
      .sort(
        ([leftCurrency, left], [rightCurrency, right]) =>
          Math.abs(right.primary) - Math.abs(left.primary) ||
          leftCurrency.localeCompare(rightCurrency),
      )
      .map(([currency, value]) => ({ currency, amount: value.amount }))[0] ??
    null
  );
}

/** Investment part of a member row; a hidden member never shows amounts. */
export function buildInvestmentSummary(
  memberId: string,
  isHidden: boolean,
  byMember: ReadonlyMap<string, MemberInvestmentTotals>,
  workspaceTotal: number,
) {
  if (isHidden) {
    return {
      isInvestor: false,
      totalInvestedPrimary: 0,
      investmentSharePercent: 0,
      investmentsCount: 0,
    };
  }
  const totals = byMember.get(memberId);
  const display = investmentCurrencyDisplay(totals);
  return {
    isInvestor: (totals?.total ?? 0) > 0,
    totalInvestedPrimary: totals?.total ?? 0,
    displayCurrency: display?.currency ?? null,
    totalInvestedDisplay: display?.amount ?? null,
    investmentSharePercent:
      workspaceTotal > 0 ? ((totals?.total ?? 0) / workspaceTotal) * 100 : 0,
    investmentsCount: totals?.count ?? 0,
  };
}
