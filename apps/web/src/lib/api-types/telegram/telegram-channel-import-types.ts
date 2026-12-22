import type { TelegramChannel } from "./telegram-channels";

export type TelegramChannelImportPayload = {
  input?: string;
  username?: string;
  telegramAccountId?: string;
  acquisitionType?: "CREATED" | "PURCHASED";
  postsSyncFrom?: string | null;
  inviteLinksSyncFrom?: string | null;
  purchaseTransactionId?: string | null;
};

export type TelegramChannelBatchImportResult = {
  channels: TelegramChannel[];
  failures: Array<{ input: string; error: string }>;
};

export type TelegramAccountChannelImportItem = {
  telegramChannelId: string;
  acquisitionType?: "CREATED" | "PURCHASED";
  postsSyncFrom?: string | null;
  inviteLinksSyncFrom?: string | null;
};
