import { telegramVideoMimeType } from "@telegram-system/shared";
import { Check } from "lucide-react";
import { type CrmForwardSource, type CrmInboxConversationItem, type CrmMessageListItem, type ResolvedEmoji } from "@telegram-system/shared";
import { crmChatActionsApi } from "@/lib/features/growth/crm-chat-actions-api";
import { renderChatEntities, withDetectedChatLinks } from "./crm-chat-entities";
import { CrmCopyMessageLinks, renderLinkifiedMessage } from "./crm-copy-message-links";
import type { CrmChatCapabilities } from "@telegram-system/shared";
import { statusColumn, type useCrmStatusColumns } from "./use-crm-status-columns";
import { CrmTagIcon, crmTagDisplayName } from "./crm-tag-presentation";
import type { ChatCapabilities, ChatConversation, ChatMessage } from "@/components/chat/types";
import { telegramPreviewPlainText } from "@/components/features/telegram/telegram/telegram-post-preview-markup";
import type { UiText } from "@/i18n/ui-text";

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

export function toChatConversation(item: CrmInboxConversationItem, columns: ReturnType<typeof useCrmStatusColumns>, tx: UiText = (text) => text): ChatConversation {
  const status = item.state === "ACTIVE"
    ? statusColumn(columns, item.clientStatus ?? "UNCLASSIFIED")
    : undefined;
  return { id: item.id, title: crmConversationTitle(item),
    muted: (item.telegramMuteUntil ?? 0) > Date.now() / 1000,
    preview: item.lastMessage?.origin === "MANUAL" ? telegramPreviewPlainText(item.lastMessage.text ?? "") : item.lastMessage?.text ?? tx("No messages yet"),
    lastActivityAt: item.lastMessageAt ?? undefined, unreadCount: item.unreadCount,
    tags: item.tags?.map((tag) => ({ id: tag.id, name: crmTagDisplayName(tag, tx), color: tag.color, icon: tag.emojiPresentation ? <CrmTagIcon tag={tag} /> : undefined })),
    status: status && tx(status.label),
    statusIcon: status && <status.Icon size={12} aria-hidden className={`shrink-0 ${status.iconClass}`} />,
    statusSuffix: item.clientStatus === "LEADS" && item.leadConfiguration && (() => {
      const configured = item.leadConfiguration.hasChannel && item.leadConfiguration.hasPrice;
      return <span role="img" aria-label={tx(configured ? "Configured" : "Not configured")}
        className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border ${configured ? "border-emerald-500 bg-emerald-500 text-white" : "border-neutral-400"}`}>
        {configured && <Check size={10} strokeWidth={3} aria-hidden />}
      </span>;
    })(),
    statusTitle: status && item.clientStatus === "LEADS" && item.leadConfiguration
      ? `${tx(status.label)} · ${tx(item.leadConfiguration.hasChannel && item.leadConfiguration.hasPrice ? "Configured" : "Not configured")}` : undefined,
    avatarPresentation: item.peer.avatarPresentation ?? (item.peer.photoUrl ? { type: "image", id: item.peer.id, url: item.peer.photoUrl, name: crmConversationTitle(item) } : null) };
}

function chatInlineLinks(value: unknown, assets?: Record<string, ResolvedEmoji>, tx: UiText = (text) => text): ChatMessage["inlineLinks"] {
  if (!Array.isArray(value)) return undefined;
  return value.flatMap((row: unknown) => {
    if (!Array.isArray(row)) return [];
    const links = row.flatMap((item: unknown): NonNullable<ChatMessage["inlineLinks"]>[number] => {
      if (!item || typeof item !== "object") return [];
      const { text, url, style, iconCustomEmojiId, telegramOnly } = item as Record<string, unknown>;
      if (typeof text !== "string") return [];
      const safeUrl = typeof url === "string" && /^https?:\/\//i.test(url) ? url : undefined;
      if (telegramOnly !== true && safeUrl === undefined) return [];
      return [{
        text,
        url: telegramOnly === true ? undefined : safeUrl,
        unavailableReason: telegramOnly === true ? tx("Available in Telegram") : undefined,
        style: style === "primary" || style === "success" || style === "danger" ? style : undefined,
        iconPresentation: typeof iconCustomEmojiId === "string" && /^\d{1,20}$/.test(iconCustomEmojiId)
          ? assets?.[iconCustomEmojiId]
          : undefined,
      }];
    });
    return links.length ? [links] : [];
  });
}

export function toChatMessage(message: CrmMessageListItem, history: CrmMessageListItem[] | Map<number | string, CrmMessageListItem> = [], readOutboxMax?: number | null, assets?: Record<string, ResolvedEmoji>, avatars?: { account?: ResolvedEmoji; peer?: ResolvedEmoji }, tx: UiText = (text) => text): ChatMessage {
  const meta = message.contentMetadata;
  const media = meta?.media as { kind?: string; fileName?: string; mimeType?: string; size?: number; width?: number; height?: number } | undefined;
  const mediaKind = media?.kind === "file" && telegramVideoMimeType(media.mimeType, media.fileName)
    ? "video" : media?.kind;
  const reference = meta?.replyToTelegramMessageId ?? meta?.replyToMessageId;
  const original = reference !== undefined ? history instanceof Map ? history.get(reference as number | string) : history.find((item) => item.telegramMessageIdNumeric === reference || item.id === reference) : undefined;
  const text = message.text ?? "";
  const entities = meta?.entities;
  const reactions = Array.isArray(meta?.reactions) ? meta.reactions.filter((item): item is { emoji: string; count: number; chosen?: boolean; displayEmoji?: string } => !!item && typeof item.emoji === "string" && typeof item.count === "number") : undefined;
  const forwarded = meta?.forwarded as CrmForwardSource | undefined;
  const sourceUsername = typeof forwarded?.username === "string" && /^[a-z0-9_]{1,32}$/i.test(forwarded.username)
    ? forwarded.username
    : undefined;
  const sourceName = forwarded?.author || (sourceUsername ? `@${sourceUsername}` : undefined);
  const sourcePostId = forwarded?.postId;
  const sourcePath = Number.isSafeInteger(sourcePostId) && (sourcePostId ?? 0) > 0 ? `/${sourcePostId}` : "";
  const avatar = forwarded?.avatarPresentation;
  const sourceIcon: ResolvedEmoji | undefined = avatar?.type === "image" && /^data:image\/webp;base64,[a-z0-9+/=]+$/i.test(avatar.url)
    ? avatar
    : sourceUsername ? { type: "image", id: sourceUsername, url: `https://t.me/i/userpic/320/${sourceUsername}.jpg` } : undefined;
  const deleted = !!message.deletedAt;
  return { id: message.id, presentation: "telegram", text, albumId: !deleted && typeof meta?.albumId === "string" ? meta.albumId : undefined, direction: message.direction === "OUTBOUND" ? "outgoing" : "incoming", sentAt: message.sentAt,
    editedAt: message.editedAt ?? undefined, deleted,
    status: message.deliveryState === "PENDING" ? "sending" : message.deliveryState !== "FAILED" && message.direction === "OUTBOUND" && (message.readState === "READ" || (message.telegramMessageIdNumeric != null && readOutboxMax != null && message.telegramMessageIdNumeric <= readOutboxMax)) ? "read" : message.deliveryState === "UNKNOWN" && message.telegramMessageIdNumeric != null && message.direction === "OUTBOUND" ? "sent" : message.deliveryState.toLowerCase() as ChatMessage["status"],
    replyTo: meta?.replyToTelegramMessageId || meta?.replyToMessageId ? { id: original?.id ?? `unavailable:${meta.replyToTelegramMessageId}`, text: original?.deletedAt ? tx("Original message deleted") : original?.text ?? tx("Original message is outside loaded history") } : null,
    forwardSource: !deleted && forwarded ? {
      author: sourceName,
      href: sourceUsername ? `https://t.me/${sourceUsername}${sourcePath}` : undefined,
      label: tx(sourceName ? "Forwarded from" : "Forwarded message"),
      icon: sourceIcon,
    } : undefined,
    inlineLinks: !deleted ? chatInlineLinks(meta?.inlineLinks, assets, tx) : undefined,
    mediaBeforeText: !deleted && (mediaKind === "image" || mediaKind === "video"),
    reactions: !deleted ? reactions?.map((reaction) => ({
      ...reaction, reactorAvatar: reaction.count === 1 && typeof reaction.chosen === "boolean" ? (reaction.chosen ? avatars?.account : avatars?.peer) : undefined,
      iconPresentation: reaction.emoji.startsWith("custom:") ? assets?.[reaction.emoji.slice(7)] : undefined,
    })) : undefined,
    actionCapabilities: { canEdit: !deleted && message.direction === "OUTBOUND" && !media && !meta?.aiDraftId, canDelete: !deleted, canReply: !deleted, canReact: !deleted, canForward: !deleted && !meta?.protectedContent },
    attachments: !deleted && media && mediaKind && ["image", "audio", "video", "file"].includes(mediaKind) ? [{
      id: message.id,
      kind: mediaKind as "image" | "audio" | "video" | "file",
      name: media.fileName ?? tx("Telegram attachment"),
      previewOnScroll: mediaKind === "image",
      dimensions: media.width && media.height && media.width > 0 && media.height > 0 ? { width: media.width, height: media.height } : undefined,
      sizeLabel: media.size ? `${(media.size / 1024).toFixed(1)} KB` : undefined,
      load: (signal) => crmChatActionsApi.download(message.conversationId, message.id, signal),
      openVideo: mediaKind === "video" ? (signal) => crmChatActionsApi.openVideo(message.conversationId, message.id, signal) : undefined,
    }] : undefined,
    content: deleted ? undefined : Array.isArray(entities) ? <CrmCopyMessageLinks>{renderChatEntities(text, withDetectedChatLinks(text, entities), assets)}</CrmCopyMessageLinks> : message.origin === "MANUAL" && !meta?.telegramText ? <CrmCopyMessageLinks><span dangerouslySetInnerHTML={{ __html: renderLinkifiedMessage(text, true) }} /></CrmCopyMessageLinks> : /https?:\/\//i.test(text) ? <CrmCopyMessageLinks><span dangerouslySetInnerHTML={{ __html: renderLinkifiedMessage(text, false) }} /></CrmCopyMessageLinks> : undefined };
}
