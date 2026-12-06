export type TelegramPublicChannelImportStatus =
  | "PENDING"
  | "RUNNING"
  | "SUCCESS"
  | "PARTIAL"
  | "FAILED"
  | "CANCELLED";

export type TelegramPublicChannelImportItem =
  | { input: string; status: "IMPORTED"; channelId: string }
  | { input: string; status: "FAILED"; error: string };

export type TelegramPublicChannelImportOperation = {
  id: string;
  status: TelegramPublicChannelImportStatus;
  total: number;
  completed: number;
  items: TelegramPublicChannelImportItem[];
  createdAt: string;
  updatedAt: string;
};

export type TelegramPublicChannelImportAdmission = {
  clientCommandId: string;
  inputs: string[];
};
