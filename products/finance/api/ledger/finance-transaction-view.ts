import { Prisma } from '@prisma/client';
import type { ConsumerFinanceExpenseParticipant } from '@telegram-system/shared';
import { financeLocalCalendarDate } from '@consumer-finance/api/obligations/finance-obligation-date';
import {
  financeAccountEmoji,
  financeCategoryEmoji,
  financeIconPresentation,
} from '@consumer-finance/api/catalog/finance-entity-emoji';

export const financeTransactionSelect = {
  id: true,
  accountId: true,
  categoryId: true,
  type: true,
  purpose: true,
  amount: true,
  economicAmount: true,
  currency: true,
  necessity: true,
  valuationCurrency: true,
  amountInValuationCurrency: true,
  exchangeRateToValuation: true,
  valuationRateAt: true,
  occurredAt: true,
  description: true,
  merchantDisplay: true,
  merchantNormalized: true,
  source: true,
  deletedAt: true,
  account: {
    select: { id: true, name: true, currency: true, type: true, emoji: true },
  },
  category: {
    select: { id: true, name: true, key: true, type: true, emoji: true },
  },
  debtSettlementReceipt: { select: { debtId: true } },
  originatedDebts: {
    select: { id: true, name: true, amount: true, dueAt: true, scheduleTimezone: true },
    orderBy: [{ status: 'asc' }, { id: 'asc' }],
    take: 20,
  },
  debtGrowths: {
    select: { debtId: true, amount: true, debt: { select: { name: true } } },
    orderBy: { debtId: 'asc' },
    take: 20,
  },
  refundOfId: true,
  refunds: {
    where: { deletedAt: null },
    select: {
      id: true, accountId: true, currency: true, amount: true,
      refundParticipant: true, refundAmountInExpenseCurrency: true, refundDebtId: true, refundShare: true,
      account: { select: { name: true } },
    },
    orderBy: { id: 'asc' },
    take: 20,
  },
  recurringPaymentOccurrence: {
    select: { recurringPaymentId: true },
  },
  items: {
    select: { categoryId: true, totalAmount: true, currency: true },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.FinanceTransactionSelect;

type FinanceTransactionViewRow = Prisma.FinanceTransactionGetPayload<{
  select: typeof financeTransactionSelect;
}>;

/**
 * Category parts of a multi-category expense. Only emitted when the item
 * totals add up to the operation amount, so analytics can never drift from it.
 */
export function financeTransactionSplits(row: FinanceTransactionViewRow) {
  const items = row.items ?? [];
  if (
    items.length < 2 ||
    row.type !== 'EXPENSE' ||
    row.purpose !== 'ORDINARY' ||
    !row.amount.gt(0) ||
    items.some((item) => item.currency !== row.currency || !item.totalAmount.gt(0))
  ) return undefined;
  if (!items.some((item) => item.categoryId)) return undefined;
  const total = items.reduce(
    (sum, item) => sum.add(item.totalAmount),
    new Prisma.Decimal(0),
  );
  if (!total.equals(row.amount)) return undefined;
  return items.map((item) => ({
    categoryId: item.categoryId,
    amount: item.totalAmount.toString(),
  }));
}

const ExactDecimal = Prisma.Decimal.clone({ precision: 65 });

function sharedParticipants(row: FinanceTransactionViewRow) {
  const participants = new Map<string, ConsumerFinanceExpenseParticipant>();
  for (const debt of row.originatedDebts ?? []) {
    if (!debt.dueAt) continue;
    participants.set(debt.id, {
      originatedDebtId: debt.id,
      name: debt.name, amount: debt.amount.toFixed(),
      dueDate: financeLocalCalendarDate(debt.dueAt, debt.scheduleTimezone),
    });
  }
  for (const growth of row.debtGrowths ?? []) {
    participants.set(growth.debtId, {
      debtId: growth.debtId, name: growth.debt.name, amount: growth.amount.toFixed(),
    });
  }
  for (const { id, refundDebtId, refundParticipant, refundShare, refundAmountInExpenseCurrency, accountId, amount } of row.refunds ?? []) {
    const key = refundDebtId || id;
    const debt = participants.get(key);
    participants.set(key, {
      ...debt,
      name: refundParticipant!,
      amount: refundShare?.toFixed() ?? new ExactDecimal(debt?.amount ?? 0).plus(refundAmountInExpenseCurrency!).toFixed(),
      refund: { accountId, amount: amount.toFixed() },
    });
  }
  return [...participants.values()];
}

export function financeTransactionView(row: FinanceTransactionViewRow) {
  const participants = row.purpose === 'ORDINARY' && row.type === 'EXPENSE' ? sharedParticipants(row) : [];
  const originatedDebtId = row.originatedDebts?.[0]?.id;
  const debtGrowths = row.debtGrowths?.map(({ debtId, amount, debt }) => ({
    debtId,
    name: debt.name,
    amount: amount.toString(),
  }));
  return {
    id: row.id,
    accountId: row.accountId,
    categoryId: row.categoryId,
    type: row.type,
    purpose: row.purpose,
    amount: row.amount.toString(),
    economicAmount: row.economicAmount?.toString() ?? row.amount.toString(),
    currency: row.currency,
    necessity: row.necessity ?? 'UNSPECIFIED',
    occurredAt: row.occurredAt,
    description: row.description,
    merchantDisplay: row.merchantDisplay,
    merchantNormalized: row.merchantNormalized,
    source: row.source,
    recurringPaymentId: row.recurringPaymentOccurrence?.recurringPaymentId ?? null,
    debtSettlementDebtId: row.debtSettlementReceipt?.debtId ?? null,
    ...(originatedDebtId ? { originatedDebtId } : {}),
    ...(debtGrowths?.length ? { debtGrowths } : {}),
    ...(row.refundOfId ? { refundOfId: row.refundOfId } : {}),
    ...(participants.length ? { sharedParticipants: participants } : {}),
    ...(row.refunds?.length ? { refunds: row.refunds.map((refund) => ({
      id: refund.id, name: refund.refundParticipant!, accountId: refund.accountId,
      accountName: refund.account.name, currency: refund.currency, amount: refund.amount.toString(),
      amountInExpenseCurrency: refund.refundAmountInExpenseCurrency!.toFixed(),
    })) } : {}),
    itemCount: row.items?.length ?? 0,
    splits: financeTransactionSplits(row),
    account: row.account
      ? {
          id: row.account.id,
          name: row.account.name,
          currency: row.account.currency,
          iconPresentation: financeIconPresentation(
            row.account.emoji,
            financeAccountEmoji(row.account.type),
          ),
        }
      : undefined,
    category: row.category
      ? {
          id: row.category.id,
          name: row.category.name,
          key: row.category.key,
          type: row.category.type,
          iconPresentation: financeIconPresentation(
            row.category.emoji,
            financeCategoryEmoji(row.category.name, row.category.key),
          ),
        }
      : null,
    valuationSnapshot:
      row.valuationCurrency &&
      row.amountInValuationCurrency &&
      row.exchangeRateToValuation
        ? {
            currency: row.valuationCurrency,
            amount: row.amountInValuationCurrency.toString(),
            exchangeRate: row.exchangeRateToValuation.toString(),
            rateAt: row.valuationRateAt?.toISOString() || null,
          }
        : null,
  };
}

export function financeTransactionSearchFilter(
  search?: string,
): Prisma.FinanceTransactionWhereInput {
  const value = search?.trim();
  return value
    ? {
        OR: [
          { description: { contains: value, mode: 'insensitive' } },
          { merchantDisplay: { contains: value, mode: 'insensitive' } },
          { merchantNormalized: { contains: value, mode: 'insensitive' } },
          { category: { name: { contains: value, mode: 'insensitive' } } },
        ],
      }
    : {};
}
