import { SYSTEM_BRAND } from "@/lib/app-brand";
import { type CrmInboxConversationItem, type CrmMessageListItem, type ResolvedEmoji } from "@telegram-system/shared";
import { crmChatActionsApi } from "@/lib/features/growth/crm-chat-actions-api";
import { renderChatEntities } from "./crm-chat-entities";
import type { CrmChatCapabilities } from "@telegram-system/shared";
import { crmStatusColumns } from "./crm-status-presentation";
import { CrmTagIcon, crmTagDisplayName } from "./crm-tag-presentation";
import type { ChatCapabilities, ChatConversation, ChatMessage } from "@/components/chat/types";
import { renderTelegramPreviewInlineMarkup, telegramPreviewPlainText } from "@/components/features/telegram/telegram/telegram-post-preview-markup";

export function crmChatCapabilities(canSend: boolean, server?: CrmChatCapabilities): ChatCapabilities {
  return { canSend, canReply: canSend && !!server?.canReply, canEdit: canSend && !!server?.canEdit,
    canDelete: canSend && !!server?.canDelete, canReact: canSend && !!server?.canReact,
    canForward: canSend && !!server?.canForward, canUpload: canSend && !!server?.canUpload,
    canSendVoice: canSend && !!server?.canSendVoice, canFormatText: canSend };
}

export function crmConversationTitle(item: Pick<CrmInboxConversationItem, "contact" | "peer">) {
  return item.contact?.displayName || [item.peer.firstName, item.peer.lastName].filter(Boolean).join(" ") ||
    (item.peer.username ? `@${item.peer.username}` : item.peer.telegramUserId);
}

export function toChatConversation(item: CrmInboxConversationItem): ChatConversation {
  return { id: item.id, title: crmConversationTitle(item),
    muted: (item.telegramMuteUntil ?? 0) > Date.now() / 1000,
    preview: item.lastMessage?.origin === "MANUAL" ? telegramPreviewPlainText(item.lastMessage.text ?? "") : item.lastMessage?.text ?? "No messages yet",
    lastActivityAt: item.lastMessageAt ?? undefined, unreadCount: item.unreadCount,
    tags: item.tags?.map((tag) => ({ id: tag.id, name: crmTagDisplayName(tag), color: tag.color, icon: <CrmTagIcon tag={tag} /> })),
    status: item.clientStatus ? crmStatusColumns.find(({ key }) => key === item.clientStatus)?.label : undefined,
    avatarPresentation: item.peer.photoUrl ? { type: "image", id: item.peer.id, url: item.peer.photoUrl, name: crmConversationTitle(item) } : null };
}

function chatInlineLinks(value: unknown): ChatMessage["inlineLinks"] {
  if (!Array.isArray(value)) return undefined;
  return value.flatMap((row: unknown) => {
    if (!Array.isArray(row)) return [];
    const links = row.flatMap((link) => {
      if (typeof link?.text !== "string" || !(link.telegramOnly === true ||
        (typeof link.url === "string" && /^https?:\/\//i.test(link.url)))) return [];
      const { text, url, style, iconCustomEmojiId, telegramOnly } = link;
      return [{ text, url: telegramOnly ? undefined : url, telegramOnly: telegramOnly === true, style: ["primary", "success", "danger"].includes(style) ? style : undefined,
        iconCustomEmojiId: typeof iconCustomEmojiId === "string" && /^\d{1,20}$/.test(iconCustomEmojiId) ? iconCustomEmojiId : undefined }];
    });
    return links.length ? [links] : [];
  });
}

export function toChatMessage(message: CrmMessageListItem, history: CrmMessageListItem[] | Map<number | string, CrmMessageListItem> = [], readOutboxMax?: number | null, assets?: Record<string, ResolvedEmoji>): ChatMessage {
  const meta = message.contentMetadata;
  const media = meta?.media as { kind?: string; fileName?: string; size?: number; width?: number; height?: number } | undefined;
  const reference = meta?.replyToTelegramMessageId ?? meta?.replyToMessageId;
  const original = reference !== undefined ? history instanceof Map ? history.get(reference as number | string) : history.find((item) => item.telegramMessageIdNumeric === reference || item.id === reference) : undefined;
  const text = message.text ?? "";
  const entities = meta?.entities;
  const reactions = Array.isArray(meta?.reactions) ? meta.reactions.filter((item): item is { emoji: string; count: number; chosen?: boolean; displayEmoji?: string } => !!item && typeof item.emoji === "string" && typeof item.count === "number") : undefined;
  const forwarded = meta?.forwarded as { author?: string; username?: string; avatarUrl?: string; postId?: number } | undefined;
  const deleted = !!message.deletedAt;
  return { id: message.id, presentation: "telegram", text, albumId: !deleted && typeof meta?.albumId === "string" ? meta.albumId : undefined, direction: message.direction === "OUTBOUND" ? "outgoing" : "incoming", sentAt: message.sentAt,
    editedAt: message.editedAt ?? undefined, deleted,
    status: message.deliveryState === "PENDING" ? "sending" : message.deliveryState !== "FAILED" && message.direction === "OUTBOUND" && (message.readState === "READ" || (message.telegramMessageIdNumeric != null && readOutboxMax != null && message.telegramMessageIdNumeric <= readOutboxMax)) ? "read" : message.deliveryState === "UNKNOWN" && message.telegramMessageIdNumeric != null && message.direction === "OUTBOUND" ? "sent" : message.deliveryState.toLowerCase() as ChatMessage["status"],
    replyTo: meta?.replyToTelegramMessageId || meta?.replyToMessageId ? { id: original?.id ?? `unavailable:${meta.replyToTelegramMessageId}`, text: original?.deletedAt ? "Original message deleted" : original?.text ?? "Original message is outside loaded history" } : null,
    forwardSource: !deleted && forwarded ? {
      ...forwarded,
      ...(forwarded.username?.toLowerCase() === "nexeloq_bot"
        ? { icon: { type: "image", id: "nexeloq_bot", name: "Nexeloq Bot", url: SYSTEM_BRAND.productionLogo } }
        : forwarded.avatarUrl && /^data:image\/jpeg;base64,[a-z0-9+/=]+$/i.test(forwarded.avatarUrl)
          ? { icon: { type: "image", id: message.id, name: forwarded.author ?? "", url: forwarded.avatarUrl } }
          : {}),
    } : undefined,
    inlineLinks: !deleted ? chatInlineLinks(meta?.inlineLinks)?.map((row) => row.map((link) => ({
      ...link, iconPresentation: link.iconCustomEmojiId ? assets?.[link.iconCustomEmojiId] : undefined,
    }))) : undefined,
    mediaBeforeText: !deleted && (media?.kind === "image" || media?.kind === "video"),
    reactions: !deleted ? reactions?.map((reaction) => ({
      ...reaction, iconPresentation: reaction.emoji.startsWith("custom:") ? assets?.[reaction.emoji.slice(7)] : undefined,
    })) : undefined,
    actionCapabilities: { canEdit: !deleted && message.direction === "OUTBOUND" && !media && !meta?.aiDraftId, canDelete: !deleted, canReply: !deleted, canReact: !deleted, canForward: !deleted && !meta?.protectedContent },
    attachments: !deleted && media?.kind && ["image", "audio", "video", "file"].includes(media.kind) ? [{ id: message.id, kind: media.kind as "image" | "audio" | "video" | "file", name: media.fileName ?? "Telegram attachment", previewOnScroll: media.kind === "image", dimensions: media.width && media.height && media.width > 0 && media.height > 0 ? { width: media.width, height: media.height } : undefined, sizeLabel: media.size ? `${(media.size / 1024).toFixed(1)} KB` : undefined, load: (signal) => crmChatActionsApi.download(message.conversationId, message.id, signal) }] : undefined,
    content: deleted ? undefined : Array.isArray(entities) ? renderChatEntities(text, entities, assets) : message.origin === "MANUAL" && !meta?.telegramText ? <span dangerouslySetInnerHTML={{ __html: renderTelegramPreviewInlineMarkup(text) }} /> : undefined };
}
