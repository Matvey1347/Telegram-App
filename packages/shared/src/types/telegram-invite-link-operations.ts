export type TelegramInviteLinkOperationItemInput = {
  channelId: string;
  title: string;
  mtprotoAccountId?: string;
  requestNeeded?: boolean;
  expiresAt?: string;
  usageLimit?: number;
  monthlyFeeStars?: number;
};

export type TelegramInviteLinkOperationAdmission = {
  clientCommandId: string;
  items: TelegramInviteLinkOperationItemInput[];
};

export type TelegramInviteLinkOperationItem = {
  channelId: string;
  title: string;
  status: 'PENDING' | 'RUNNING' | 'SUCCESS' | 'FAILED' | 'UNKNOWN' | 'CANCELLED';
  result?: { id: string; name: string; url: string };
  error?: string;
  canRetry?: boolean;
  retryProjection?: boolean;
  remoteConfirmed?: boolean;
};

export type TelegramInviteLinkOperation = {
  id: string;
  clientCommandId: string;
  status: 'PENDING' | 'RUNNING' | 'SUCCESS' | 'PARTIAL' | 'FAILED' | 'CANCELLED';
  total: number;
  completed: number;
  items: TelegramInviteLinkOperationItem[];
  createdAt: string;
  updatedAt: string;
};
