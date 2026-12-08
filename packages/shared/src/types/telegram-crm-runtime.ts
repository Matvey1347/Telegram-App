import type { ResolvedEmoji } from "./resolved-emoji";
import type { CrmManualSalesStatus } from "./telegram-crm-sales-workflow";
import type {
  CrmConversation,
  CrmConversationState,
  CrmTagSummary,
  CrmMessageWithAttribution,
} from "./telegram-crm";

export type CrmTelegramCheckpoint = {
  pts: number;
  qts: number;
  date: number;
  seq: number;
};

export type CrmInitialSyncResult = {
  accountId: string;
  scannedDialogs: number;
  importedPeers: number;
  importedConversations: number;
  importedMessages: number;
  nextCursor: string | null;
  exhausted: boolean;
};

type CrmRealtimeBase = {
  workspaceId: string;
  occurredAt: string;
};

export type CrmChatPresenceSnapshot = {
  presence: Extract<CrmChatActivity, { kind: "presence" }> | null;
  peerKind: "PERSON" | "BOT" | "SELF" | null;
};

export type CrmChatActivity =
  | { kind: "typing"; activeUntil: string | null }
  | { kind: "presence"; state: "ONLINE" | "OFFLINE" | "RECENTLY" | "LAST_WEEK" | "LAST_MONTH" | "UNKNOWN"; at: string | null };

export type CrmRealtimeEvent =
  | (CrmRealtimeBase & {
      type: "conversation.activity";
      conversationId: string;
      ownerMemberId: string | null;
      activity: CrmChatActivity;
    })
  | (CrmRealtimeBase & {
      type: "conversation.metadataChanged";
      conversationId: string;
      ownerMemberId: string | null;
      state?: CrmConversationState;
      historyDeleted?: boolean;
      manualSalesStatus?: CrmManualSalesStatus | null;
      salesStatusChangedAt?: string;
      tags?: CrmTagSummary[];
    })
  | (CrmRealtimeBase & { type: "folders.updated"; ownerMemberId: null })
  | (CrmRealtimeBase & {
      type: "message.deleted";
      conversationId: string;
      contactId: string | null;
      ownerMemberId: string | null;
      messageIds: string[];
      unreadCount: number;
      lastMessage?: CrmMessageWithAttribution | null;
      lastMessageAt: string | null;
    })
  | (CrmRealtimeBase & {
      type: "message.received" | "message.sent" | "message.updated";
      conversationId: string;
      contactId: string | null;
      ownerMemberId: string | null;
      message: CrmMessageWithAttribution;
    })
  | (CrmRealtimeBase & {
      type: "conversation.unreadChanged" | "readChanged";
      outboxReadThrough?: number;
      conversationId: string;
      contactId: string | null;
      ownerMemberId: string | null;
      unreadCount: number;
    })
  | (CrmRealtimeBase & {
      type: "contact.updated";
      contactId: string;
      ownerMemberId: string | null;
      manualSalesStatus?: CrmManualSalesStatus | null;
      salesScheduleChanged?: boolean;
      salesStatusChangedAt?: string;
      nextContactAt?: string | null;
      archivedAt?: string | null;
    })
  | (CrmRealtimeBase & {
      type: "inbox.updated";
      peerId: string;
      contactId: null;
      ownerMemberId: null;
      conversation: CrmConversation | null;
    })
  | (CrmRealtimeBase & {
      type: "sync.progress";
      accountId: string;
      ownerMemberId: string;
      phase: "STARTED" | "RUNNING" | "COMPLETED" | "FAILED";
      scannedDialogs: number;
      importedPeers: number;
      importedConversations: number;
      importedMessages: number;
      current: number;
      total: number;
    });

/** Ephemeral, authorized original Premium reaction assets keyed by Telegram document ID. */
export type CrmReactionAssetsResponse = { items: Record<string, ResolvedEmoji> };

function crmMetadataRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** Asset requests may reference only IDs present in the authorized message. */
export function crmMessageCustomEmojiIds(value: unknown) {
  const metadata = crmMetadataRecord(value);
  const ids = new Set<string>();
  const add = (id: unknown) => {
    if (typeof id === "string" && /^\d{1,20}$/.test(id)) ids.add(id);
  };
  for (const value of Array.isArray(metadata?.reactions) ? metadata.reactions : []) {
    const emoji = crmMetadataRecord(value)?.emoji;
    if (typeof emoji === "string" && emoji.startsWith("custom:")) add(emoji.slice(7));
  }
  for (const value of Array.isArray(metadata?.entities) ? metadata.entities : []) {
    const entity = crmMetadataRecord(value);
    if (entity?.type === "customEmoji") add(entity.documentId);
  }
  for (const row of Array.isArray(metadata?.inlineLinks) ? metadata.inlineLinks : []) {
    if (!Array.isArray(row)) continue;
    for (const link of row) add(crmMetadataRecord(link)?.iconCustomEmojiId);
  }
  return [...ids];
}

export type CrmScheduleSyncMode = "SCHEDULES" | "FULL";
export type CrmScheduleSyncCommand = { clientCommandId: string; accountIds: string[]; mode?: CrmScheduleSyncMode };
export type CrmScheduleSyncAccountResult = {
  accountId: string;
  accountLabel: string;
  initialPhase: 'DIALOGS' | 'HISTORY' | 'COMPLETE' | null;
  scannedDialogs: number;
  importedPeers: number;
  importedConversations: number;
  importedMessages: number;
  historyFailures: number;
  status: 'PENDING'|'RUNNING'|'SUCCESS'|'FAILED'|'PARTIAL'|'CANCELLED'|'STALE';
  total: number;
  checked: number;
  failed: number;
  stale: number;
  cancelled: number;
  scheduledDialogs: number;
  updatedDialogs: number;
  errorCode: string|null;
};
export type CrmScheduleSyncOperation = {
  id: string;
  clientCommandId: string;
  accountIds:string[];
  mode:CrmScheduleSyncMode;
  acceptedAt:string;
  updatedAt:string;
  status: 'PENDING'|'RUNNING'|'SUCCESS'|'FAILED'|'PARTIAL'|'CANCELLED';
  total:number;
  checked:number;
  failed:number;
  stale:number;
  cancelled:number;
  scheduledDialogs:number;
  updatedDialogs:number;
  canCancel:boolean;
  accounts:CrmScheduleSyncAccountResult[];
};

export type CrmScheduleSyncTargetPage = {
  items: {
    conversationId: string;
    status: 'PENDING' | 'SUCCESS' | 'FAILED' | 'STALE' | 'CANCELLED';
    scheduledCount: number | null;
    updated: boolean;
    errorCode: string | null;
    checkedAt: string | null;
  }[];
  nextCursor: string | null;
};

export type CrmInitialSyncTargetPage = {
  items: {
    conversationId: string;
    status: 'PENDING' | 'SUCCESS' | 'FAILED' | 'STALE' | 'CANCELLED';
    importedMessages: number;
    errorCode: string | null;
    checkedAt: string | null;
  }[];
  nextCursor: string | null;
};
