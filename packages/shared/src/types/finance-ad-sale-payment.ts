import type { TelegramAdPlacementStatus } from "./telegram-ad-sales-status";
import type { DisplayMoney } from "./display-money";

/** Linked ad payment presentation. Transaction.date remains the actual cash-ledger date. */
export interface TransactionAdSalePayment {
  id: string;
  saleId: string;
  saleTitle: string;
  /** The deal has no name of its own, so `saleTitle` is only a stand-in. */
  untitled?: boolean;
  /** Only in lists and only for a member who sees this deal in Sales. */
  client?: string;
  dealKind?: 'PLACEMENT' | 'LEADS';
  paidAt: string;
  /** Optimistic edit token of the linked payment. */
  updatedAt: string;
  externalCashDateRecognition?: boolean;
  status: 'ACTIVE' | 'VOIDED';
  kind: 'payment' | 'reversal';
  allocations: {
    placementId: string;
    channelId: string;
    channelTitle: string;
    /** Confirmed publication instant, otherwise planned placement instant. */
    date: string;
    confirmed: boolean;
    recognized: boolean;
    status: TelegramAdPlacementStatus;
    amount: number;
    currency: string;
    displayAmount?: DisplayMoney;
  }[];
  unallocatedAmount: number;
  displayUnallocatedAmount?: DisplayMoney;
}
