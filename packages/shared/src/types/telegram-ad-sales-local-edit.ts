import type {
  TelegramAdSaleOrigin,
  TelegramAdSaleReturnType,
} from "./telegram-ad-sales";

export const TELEGRAM_AD_SALE_LOCAL_NOTE_LIMIT = 20;

export type TelegramAdSaleDescription = {
  returnType: TelegramAdSaleReturnType;
  returnComment: string | null;
  origin: TelegramAdSaleOrigin;
};

export type TelegramAdSalePaymentNoteBaseline = {
  accountId: string;
  transactionId: string | null;
  amount: string;
  currency: string;
  amountInPrimaryCurrency: string;
  exchangeRateToPrimary: string;
  paidAt: string;
  notes: string | null;
  allocations: Array<{
    placementId: string;
    amount: string;
    currency: string;
    amountInPrimaryCurrency: string;
  }>;
};

export type TelegramAdSaleLocalEditReceiptRequest = {
  clientCommandId: string;
  expectedSaleUpdatedAt: string;
  metadata?: {
    expected: TelegramAdSaleDescription;
    changes: Partial<TelegramAdSaleDescription>;
  };
  paymentNotes: Array<{
    paymentId: string;
    expectedUpdatedAt: string;
    expected: TelegramAdSalePaymentNoteBaseline;
    notes: string | null;
  }>;
};

export type TelegramAdSaleLocalEditReceipt = {
  id: string;
  saleId: string;
  clientCommandId: string;
  status: "SUCCESS";
  acceptedAt: string;
  expectedSaleUpdatedAt: string;
  resultSaleUpdatedAt: string;
  metadataApplied: boolean;
  payments: Array<{
    paymentId: string;
    expectedUpdatedAt: string;
    resultUpdatedAt: string;
  }>;
};
