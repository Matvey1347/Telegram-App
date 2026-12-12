import { Prisma } from '@prisma/client';
import { exactSum } from './decimal';

/** Compact authoritative inputs. Do not filter allocations to a selected channel or
 * period before validating the payment total: that hides over-allocation. */
export const adSaleRecognitionPaymentSelect = {
  id: true,
  workspaceId: true,
  telegramAdSaleId: true,
  accountId: true,
  status: true,
  paidAt: true,
  amount: true,
  currency: true,
  amountInPrimaryCurrency: true,
  exchangeRateToPrimary: true,
  sale: {
    select: {
      id: true,
      workspaceId: true,
      settlementCurrency: true,
      status: true,
      externalChannelOwner: true,
      _count: { select: { placements: true } },
    },
  },
  account: { select: { id: true, workspaceId: true, currency: true } },
  allocations: {
    select: {
      id: true,
      workspaceId: true,
      amount: true,
      currency: true,
      placement: {
        select: {
          id: true,
          workspaceId: true,
          telegramAdSaleId: true,
          telegramChannelId: true,
          currency: true,
          telegramChannel: { select: { id: true, workspaceId: true } },
          scheduledAt: true,
          publishedAt: true,
          status: true,
        },
      },
    },
  },
} satisfies Prisma.TelegramAdSalePaymentSelect;

export type AdSaleRecognitionPayment = Prisma.TelegramAdSalePaymentGetPayload<{
  select: typeof adSaleRecognitionPaymentSelect;
}>;

export const adSaleRecognitionReceiptSelect = {
  id: true,
  workspaceId: true,
  accountId: true,
  telegramChannelId: true,
  date: true,
  type: true,
  amount: true,
  currency: true,
  amountInPrimaryCurrency: true,
  exchangeRateToPrimary: true,
  telegramAdSalePayment: { select: adSaleRecognitionPaymentSelect },
} satisfies Prisma.TransactionSelect;

type Receipt = {
  workspaceId: string;
  accountId: string;
  date: Date;
  type: string;
  amount?: unknown;
  currency: string;
  amountInPrimaryCurrency: unknown;
  storedAmountInPrimaryCurrency?: unknown;
  exchangeRateToPrimary?: unknown;
  telegramAdSalePayment?:
    | (Omit<
        AdSaleRecognitionPayment,
        'amountInPrimaryCurrency' | 'exchangeRateToPrimary' | 'sale'
      > & {
        sale: Pick<
          AdSaleRecognitionPayment['sale'],
          'id' | 'workspaceId' | 'settlementCurrency'
        > &
          Partial<
            Pick<
              AdSaleRecognitionPayment['sale'],
              'status' | 'externalChannelOwner' | '_count'
            >
          >;
      } & Partial<
          Pick<
            AdSaleRecognitionPayment,
            'amountInPrimaryCurrency' | 'exchangeRateToPrimary'
          >
        >)
    | null;
};

type RecognitionSlice = {
  placementId: string;
  channelId: string;
  date: Date;
  confirmed: boolean;
  amount: number;
  amountInPrimaryCurrency: number;
};

function decimalEquals(left: Prisma.Decimal, right: unknown) {
  if (
    right instanceof Prisma.Decimal ||
    typeof right === 'string' ||
    typeof right === 'number'
  ) {
    try {
      return left.eq(right);
    } catch {
      return false;
    }
  }
  return false;
}

/** The ledger receipt is the monetary ceiling. Preserve its valuation, and
 * derive placement dates from the current authoritative allocation relations. */
export function splitAdSaleReceipt(receipt: Receipt, workspaceId: string) {
  const payment = receipt.telegramAdSalePayment;
  const slices: RecognitionSlice[] = [];
  const primaryAmount = Number(receipt.amountInPrimaryCurrency);
  const empty = {
    slices,
    unallocatedCash: 0,
    ambiguousCash: 0,
    externalCash: 0,
    externalAmount: 0,
  };
  if (!payment || payment.status !== 'ACTIVE') return empty;
  if (
    receipt.workspaceId !== workspaceId ||
    payment.workspaceId !== workspaceId ||
    receipt.accountId !== payment.accountId ||
    payment.sale.workspaceId !== workspaceId ||
    payment.sale.id !== payment.telegramAdSaleId ||
    payment.sale.settlementCurrency !== payment.currency ||
    payment.account.workspaceId !== workspaceId ||
    payment.account.id !== payment.accountId ||
    payment.account.currency !== payment.currency ||
    receipt.type !== 'income' ||
    receipt.currency !== payment.currency ||
    +receipt.date !== +payment.paidAt ||
    !decimalEquals(payment.amount, receipt.amount) ||
    !payment.amount.gt(0) ||
    (payment.amountInPrimaryCurrency != null &&
      !decimalEquals(
        payment.amountInPrimaryCurrency,
        receipt.storedAmountInPrimaryCurrency ??
          receipt.amountInPrimaryCurrency,
      )) ||
    (payment.exchangeRateToPrimary != null &&
      receipt.exchangeRateToPrimary != null &&
      !decimalEquals(
        payment.exchangeRateToPrimary,
        receipt.exchangeRateToPrimary,
      )) ||
    !Number.isFinite(primaryAmount) ||
    primaryAmount < 0
  )
    return { ...empty, ambiguousCash: primaryAmount };

  const seen = new Set<string>();
  for (const allocation of payment.allocations) {
    const placement = allocation.placement;
    if (
      allocation.workspaceId !== workspaceId ||
      allocation.currency !== payment.currency ||
      allocation.amount.lt(0) ||
      placement.workspaceId !== workspaceId ||
      placement.telegramAdSaleId !== payment.telegramAdSaleId ||
      placement.telegramChannel.workspaceId !== workspaceId ||
      placement.telegramChannel.id !== placement.telegramChannelId ||
      placement.currency !== payment.currency ||
      seen.has(placement.id)
    )
      return { ...empty, ambiguousCash: primaryAmount };
    seen.add(placement.id);
  }
  if (
    exactSum(payment.allocations.map((allocation) => allocation.amount)).gt(
      payment.amount,
    )
  ) {
    return { ...empty, ambiguousCash: primaryAmount };
  }

  // External deals represent a completed sale without Telegram placements.
  // There is no channel/date to invent: recognize its actual receipt date.
  if (
    payment.sale.status === 'COMPLETED' &&
    payment.sale.externalChannelOwner?.trim() &&
    payment.sale._count?.placements === 0 &&
    payment.allocations.length === 0
  ) {
    return {
      ...empty,
      externalCash: primaryAmount,
      externalAmount: payment.amount.toNumber(),
    };
  }
  const recognizedAmounts: Prisma.Decimal[] = [];
  for (const allocation of payment.allocations) {
    const placement = allocation.placement;
    if (
      allocation.amount.eq(0) ||
      (!placement.publishedAt &&
        ['CANCELLED', 'MISSED'].includes(placement.status))
    )
      continue;
    recognizedAmounts.push(allocation.amount);
    slices.push({
      placementId: placement.id,
      channelId: placement.telegramChannelId,
      date: placement.publishedAt ?? placement.scheduledAt,
      confirmed: placement.publishedAt !== null,
      amount: allocation.amount.toNumber(),
      amountInPrimaryCurrency: allocation.amount
        .div(payment.amount)
        .mul(primaryAmount)
        .toNumber(),
    });
  }
  return {
    slices,
    unallocatedCash: exactSum([
      payment.amount,
      exactSum(recognizedAmounts).neg(),
    ])
      .div(payment.amount)
      .mul(primaryAmount)
      .toNumber(),
    ambiguousCash: 0,
    externalCash: 0,
    externalAmount: 0,
  };
}

/** Period candidates must include cash received outside the requested period. */
export function adSaleRecognitionWhere(
  range: Prisma.DateTimeFilter,
): Prisma.TelegramAdSalePaymentWhereInput {
  return {
    status: 'ACTIVE',
    OR: [
      {
        sale: {
          status: 'COMPLETED',
          externalChannelOwner: { not: null },
          placements: { none: {} },
        },
        allocations: { none: {} },
        paidAt: range,
      },
      {
        allocations: {
          some: {
            placement: {
              OR: [
                { publishedAt: range },
                {
                  publishedAt: null,
                  scheduledAt: range,
                  status: { notIn: ['CANCELLED', 'MISSED'] },
                },
              ],
            },
          },
        },
      },
    ],
  };
}
