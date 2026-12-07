import type { TelegramPublicChannelImportOperation, TelegramPublicChannelImportStatus } from "./telegram-public-channel-import";
import type { TelegramPrivateChannelImportOperation } from "./telegram-private-channel-import";

export type TelegramMixedChannelImportAdmission = {
  clientCommandId: string;
  inputs: string[];
};

export type TelegramMixedChannelImportOperation = {
  id: string;
  status: TelegramPublicChannelImportStatus;
  total: number;
  completed: number;
  publicImport?: TelegramPublicChannelImportOperation;
  privateImports: Array<TelegramPrivateChannelImportOperation & { index: number }>;
  canCancel: boolean;
  createdAt: string;
  updatedAt: string;
};
