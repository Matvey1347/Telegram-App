export type TelegramPrivateChannelImportStatus =
  | "PENDING"
  | "RUNNING"
  | "AWAITING_APPROVAL"
  | "CHECK_REQUIRED"
  | "SUCCESS"
  | "FAILED"
  | "CANCELLED";

export type TelegramPrivateChannelImportOperation = {
  id: string;
  status: TelegramPrivateChannelImportStatus;
  canCancel: boolean;
  createdAt: string;
  updatedAt: string;
  channelId?: string;
  errorCode?: string;
  initialSync?: import("./telegram-public-channel-import").TelegramPublicChannelImportOperation["initialSync"];
  initialSyncResult?: "SUCCESS" | "FAILED" | "CANCELLED";
};

export type TelegramPrivateChannelImportAdmission = {
  clientCommandId: string;
  input: string;
  initialSync?: boolean;
};
