export type TelegramPublicChannelImportStatus =
  | "PENDING"
  | "RUNNING"
  | "SUCCESS"
  | "PARTIAL"
  | "FAILED"
  | "CANCELLED";

export type TelegramPublicChannelImportItem =
  | { input: string; status: "IMPORTED"; channelId: string; initialSync?: "SUCCESS" | "FAILED" | "CANCELLED" }
  | { input: string; status: "FAILED"; error: string };

export type TelegramPublicChannelImportOperation = {
  id: string;
  status: TelegramPublicChannelImportStatus;
  total: number;
  completed: number;
  items: TelegramPublicChannelImportItem[];
  initialSync?: { channelId: string; stage: "INVITES" | "HISTORY" | "METRICS" | "OLDER_METRICS" | "BROADCAST_STATS"; metricsProcessed?: number; historyProcessed?: number; invitesProcessed?: number };
  createdAt: string;
  updatedAt: string;
};

export type TelegramPublicChannelImportAdmission = {
  clientCommandId: string;
  inputs: string[];
  initialSync?: boolean;
};
