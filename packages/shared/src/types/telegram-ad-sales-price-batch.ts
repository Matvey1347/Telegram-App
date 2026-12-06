/** A bounded durable batch of local price changes. No Telegram effects. */
export type TelegramAdSalePriceBatchRequest = {
  clientCommandId: string;
  expectedSaleUpdatedAt: string;
  placements: Array<{
    placementId: string;
    expectedUpdatedAt: string;
    agreedPrice: number;
  }>;
};

export type TelegramAdSalePriceBatchItemStatus =
  | "PENDING"
  | "RUNNING"
  | "SUCCESS"
  | "FAILED"
  | "CANCELLED";

export type TelegramAdSalePriceBatchOperation = {
  id: string;
  saleId: string;
  clientCommandId: string;
  status: TelegramAdSalePriceBatchItemStatus | "PARTIAL";
  expectedSaleUpdatedAt: string;
  currentSaleUpdatedAt: string;
  createdAt: string;
  total: number;
  completed: number;
  canCancel: boolean;
  items: Array<{
    placementId: string;
    channelId: string;
    expectedUpdatedAt: string;
    agreedPrice: string;
    status: TelegramAdSalePriceBatchItemStatus;
    resultUpdatedAt: string | null;
    errorCode: string | null;
  }>;
};
