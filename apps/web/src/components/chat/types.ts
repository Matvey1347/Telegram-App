import type { ReactNode } from "react";
import type { ResolvedEmoji } from "@telegram-system/shared";

/** Adapters expose only actions their transport and current permissions allow. */
export type ChatCapabilities = {
  canSend: boolean;
  canReply: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canReact: boolean;
  canForward: boolean;
  canUpload: boolean;
  canSendVoice: boolean;
  canFormatText: boolean;
};

export type ChatConversation = {
  id: string;
  title: string;
  subtitle?: string;
  preview?: string;
  lastActivityAt?: string | null;
  unreadCount: number;
  muted?: boolean;
  status?: string;
  statusIcon?: ReactNode;
  statusSuffix?: ReactNode;
  statusTitle?: string;
  avatarPresentation?: ResolvedEmoji | null;
  tags?: Array<{ id: string; name: string; color: string | null; icon?: ReactNode }>;
};

export type ChatAttachment = {
  id: string;
  name: string;
  kind: "image" | "file" | "audio" | "video";
  /** URLs are supplied on demand by the adapter, never resolved by Chat UI. */
  url?: string | null;
  sizeLabel?: string;
  dimensions?: { width: number; height: number };
  previewOnScroll?: boolean;
  load?: (signal: AbortSignal) => Promise<Blob>;
  openVideo?: (signal: AbortSignal) => Promise<{ url: string; downloadUrl: string }>;
};

export type ChatMessage = {
  id: string;
  text: string;
  direction: "incoming" | "outgoing";
  sentAt: string;
  editedAt?: string | null;
  deliveryLabel?: string;
  deleted?: boolean;
  forwarded?: string;
  forwardSource?: { author?: string; href?: string; label?: string; icon?: ResolvedEmoji };
  inlineLinks?: Array<Array<{ text: string; url?: string; unavailableReason?: string; style?: "primary" | "success" | "danger";
    iconPresentation?: ResolvedEmoji }>>;
  mediaBeforeText?: boolean;
  presentation?: "telegram";
  albumId?: string;
  actionCapabilities?: Partial<Pick<ChatCapabilities, "canReply" | "canEdit" | "canDelete" | "canReact" | "canForward">>;
  status?: "sending" | "sent" | "delivered" | "read" | "failed" | "unknown";
  attachments?: ChatAttachment[];
  replyTo?: { id: string; text: string; author?: string } | null;
  reactions?: Array<{ emoji: string; count: number; chosen?: boolean; displayEmoji?: string; iconPresentation?: ResolvedEmoji; reactorAvatar?: ResolvedEmoji }>;
  /** Optional safe renderer supplied by an adapter for supported text entities. */
  content?: ReactNode;
  caption?: ReactNode;
  notice?: ReactNode;
};

export type ChatActionAnchor = {
  bounds: Pick<DOMRectReadOnly, "left" | "top" | "bottom">;
  element: HTMLElement | null;
};

export type ChatMessageActions = {
  onCopy?: (message: ChatMessage) => void | Promise<void>;
  onReply?: (message: ChatMessage) => void;
  onEdit?: (message: ChatMessage) => void;
  onDelete?: (message: ChatMessage) => void;
  onDeleteForMe?: (message: ChatMessage) => void;
  onReact?: (message: ChatMessage, anchor: ChatActionAnchor) => void;
  reactionChoices?: readonly string[];
  onQuickReact?: (message: ChatMessage, emoji: string) => void;
  forwardRecipients?: (message: ChatMessage, dismiss: () => void) => ReactNode;
  onForward?: (message: ChatMessage) => void;
  /** Return false when the original is unavailable so the quote expands in place. */
  onJumpToReply?: (messageId: string) => boolean | void;
};
