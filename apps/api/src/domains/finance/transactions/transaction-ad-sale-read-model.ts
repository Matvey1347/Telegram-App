import type { TransactionAdSalePayment } from '@telegram-system/shared';
import { Prisma } from '@prisma/client';
import { WorkspaceService } from '../../../common/workspace.service';
import { withTransactionIconPresentation } from './transaction-presentation';
import {
  adSaleRecognitionPaymentSelect,
  splitAdSaleReceipt,
} from '../../telegram/telegram-ad-sales/domain/ad-sale-revenue-recognition';

const icon = {
  select: { id: true, type: true, name: true, emoji: true, imageUrl: true },
} as const;

const paymentSelect = {
  select: {
    ...adSaleRecognitionPaymentSelect,
    updatedAt: true,
    sale: {
      select: {
        ...adSaleRecognitionPaymentSelect.sale.select,
        title: true,
        dealKind: true,
        advertiserNameSnapshot: true,
        advertiserName: true,
        assignedMemberId: true,
      },
    },
    allocations: {
      select: {
        ...adSaleRecognitionPaymentSelect.allocations.select,
        placement: {
          select: {
            ...adSaleRecognitionPaymentSelect.allocations.select.placement
              .select,
            telegramChannel: {
              select: { id: true, title: true, workspaceId: true },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.Transaction$telegramAdSalePaymentArgs;

export const transactionReadInclude = {
  account: {
    include: { assignedMember: WorkspaceService.assignedMemberInclude, icon },
  },
  categoryRef: { include: { icon } },
  telegramChannel: {
    select: { id: true, title: true, username: true, photoUrl: true },
  },
  member: WorkspaceService.assignedMemberInclude,
  assignedMember: WorkspaceService.assignedMemberInclude,
  createdByUser: WorkspaceService.createdByUserInclude,
  icon,
  telegramAdSalePayment: paymentSelect,
  telegramAdSalePaymentReversal: paymentSelect,
} satisfies Prisma.TransactionInclude;

export const transactionAdSaleLinkInclude = {
  telegramAdSalePayment: {
    select: {
      id: true,
      workspaceId: true,
      telegramAdSaleId: true,
      transactionId: true,
      updatedAt: true,
      status: true,
      sale: { select: { workspaceId: true } },
    },
  },
  telegramAdSalePaymentReversal: { select: { id: true } },
} satisfies Prisma.TransactionInclude;

type TransactionWithPayment = Prisma.TransactionGetPayload<{
  include: typeof transactionReadInclude;
}>;

export function getTransactionAdSalePayment(
  row: TransactionWithPayment,
  /** The client belongs to Sales, so only a member who sees this deal there gets the name. */
  seesSale: (sale: { assignedMemberId: string | null }) => boolean = () =>
    false,
): TransactionAdSalePayment | null {
  const payment =
    row.telegramAdSalePayment ?? row.telegramAdSalePaymentReversal;
  if (
    !payment ||
    payment.workspaceId !== row.workspaceId ||
    payment.sale.workspaceId !== row.workspaceId
  )
    return null;
  const kind = row.telegramAdSalePayment ? 'payment' : 'reversal';
  const allocations = payment.allocations.filter(
    ({ workspaceId, placement }) =>
      workspaceId === row.workspaceId &&
      placement.workspaceId === row.workspaceId &&
      placement.telegramAdSaleId === payment.telegramAdSaleId &&
      placement.telegramChannel.workspaceId === row.workspaceId,
  );
  const recognition =
    kind === 'payment' && allocations.length === payment.allocations.length
      ? splitAdSaleReceipt(row, row.workspaceId)
      : null;
  const recognizedSlices = recognition?.slices ?? [];
  const recognizedByPlacement = new Map(
    recognizedSlices.map((slice) => [slice.placementId, slice]),
  );
  const recognizedAmount = recognizedSlices.reduce(
    (sum, slice) => sum.plus(slice.amount),
    new Prisma.Decimal(0),
  );
  const placementAllocations = allocations.map(
    ({ placement, amount, currency }) => {
      const recognized = recognizedByPlacement.has(placement.id);
      return {
        placementId: placement.id,
        channelId: placement.telegramChannel.id,
        channelTitle: placement.telegramChannel.title,
        date: (placement.publishedAt ?? placement.scheduledAt).toISOString(),
        confirmed: Boolean(placement.publishedAt),
        status: placement.status,
        recognized,
        amount: Number(amount),
        currency,
      };
    },
  );
  const { advertiserNameSnapshot, advertiserName, dealKind } = payment.sale;
  const client =
    seesSale(payment.sale) &&
    [advertiserNameSnapshot, advertiserName]
      .map((name) => name?.replace(/^[\s@]+/, '').trim())
      .find(Boolean);
  return {
    id: payment.id,
    saleId: payment.sale.id,
    ...(client ? { client, dealKind } : {}),
    saleTitle: payment.sale.title ?? 'Ad sale',
    ...(payment.sale.title === null ? { untitled: true } : {}),
    paidAt: payment.paidAt.toISOString(),
    updatedAt: payment.updatedAt.toISOString(),
    status: payment.status,
    kind,
    allocations: placementAllocations,
    ...(recognition?.externalAmount
      ? { externalCashDateRecognition: true }
      : {}),
    unallocatedAmount:
      kind === 'payment' && payment.status === 'ACTIVE'
        ? Number(
            row.amount
              .minus(recognizedAmount)
              .minus(recognition?.externalAmount ?? 0),
          )
        : 0,
  };
}

export function presentTransaction<T extends TransactionWithPayment>(row: T, adSalePayment = getTransactionAdSalePayment(row)) {
  // Strip internal nested relations; only the compact serializable projection leaves the API.
  const { telegramAdSalePayment, telegramAdSalePaymentReversal, ...publicRow } =
    row;
  void telegramAdSalePayment;
  void telegramAdSalePaymentReversal;
  return { ...withTransactionIconPresentation(publicRow), adSalePayment };
}
