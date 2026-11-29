import { useChatLongPress } from "./use-chat-long-press";
import { Check, CheckCheck, Clock3, ArrowUpRight, Forward, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/primitives";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { AttachmentPreview } from "./attachment-preview";
import { MessageActions } from "./message-actions";
import type { ChatCapabilities, ChatMessage, ChatMessageActions } from "./types";

const statusIcons = { sending: Clock3, sent: Check, delivered: CheckCheck, read: CheckCheck, failed: TriangleAlert, unknown: null };

const inlineLinkColors = {
  primary: "bg-[#2785c9] text-white",
  success: "bg-[#3e8840] text-white",
  danger: "bg-[#be4949] text-white",
};

export function MessageBubble({ message, capabilities, actions, onRetry, actionsOpen, onActionsOpenChange, contextMenuOnly = false }: {
  message: ChatMessage;
  capabilities: ChatCapabilities;
  actions?: ChatMessageActions;
  onRetry?: () => void;
  contextMenuOnly?: boolean;
  actionsOpen?: boolean;
  onActionsOpenChange?: (open: boolean) => void;
}) {
  const longPress = useChatLongPress();
  const telegram = message.presentation === "telegram";
  const visualMedia = telegram && message.mediaBeforeText && !message.deleted;
  const hasKeyboard = !message.deleted && Boolean(message.inlineLinks?.length);
  const outgoing = message.direction === "outgoing";
  const StatusIcon = message.status ? statusIcons[message.status] : null;
  const date = new Date(message.sentAt);
  const validDate = !Number.isNaN(date.getTime());
  const hasText = message.deleted || Boolean(message.text || message.content || !message.attachments?.length);
  const metadata = (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap align-baseline text-[10px] leading-none text-neutral-300 ${visualMedia ? "float-right ml-2 mt-0.5" : ""}`}>
      {message.editedAt && !message.deleted ? <span>Edited ·</span> : null}
      <time dateTime={message.sentAt} title={validDate ? date.toLocaleString() : undefined}>{validDate ? date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", ...(telegram ? { hourCycle: "h23" as const } : {}) }) : ""}</time>
      {message.deliveryLabel && !message.deleted ? <span role="status">{message.deliveryLabel}</span> : null}
      {outgoing && StatusIcon && !message.deleted ? <span aria-label={message.status}><StatusIcon size={13} aria-hidden /></span> : null}
      {message.status === "failed" && !message.deliveryLabel && !message.deleted ? <span className="text-rose-300">Send failed</span> : null}
    </span>
  );
  const media = !message.deleted && message.attachments?.map((attachment) => <AttachmentPreview key={attachment.id} attachment={attachment} integrateMedia={visualMedia} />);
  const source = message.forwardSource;
  const sourceName = source?.author || (source?.username ? `@${source.username}` : undefined);
  const sourceLabel = sourceName ? <span className="inline-flex min-w-0 items-center gap-1.5 font-medium"><IconAvatar label={sourceName} icon={source?.icon} decorative size="xs" className="!size-5 !rounded-full" /><span className="truncate">{sourceName}</span></span> : null;
  return (
    <li data-message-id={message.id} className={`flex min-w-0 flex-col ${outgoing ? "items-end" : "items-start"}`}>
      <div className={telegram
        ? `min-w-0 max-w-[min(89%,450px)] [font-family:system-ui,sans-serif] ${visualMedia ? "w-[320px]" : hasKeyboard ? "w-fit min-w-[min(200px,89%)]" : "w-fit"}`
        : "w-fit min-w-0 max-w-[89%] md:max-w-[80%]"}>
      <article
        tabIndex={message.deleted ? undefined : 0}
        onContextMenu={(event) => { if (!message.deleted && onActionsOpenChange) { event.preventDefault(); onActionsOpenChange(true); } }}
        onKeyDown={(event) => {
          if (!message.deleted && (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) {
            event.preventDefault();
            onActionsOpenChange?.(true);
          }
        }}
        onPointerDown={(event) => {
          if (contextMenuOnly && !message.deleted && onActionsOpenChange && !(event.target as Element).closest("button,a,input,video,audio")) {
            longPress.begin(event, () => onActionsOpenChange(true));
          }
        }}
        onPointerMove={longPress.move}
        onPointerUp={longPress.cancel}
        onPointerCancel={longPress.cancel}
        onClickCapture={(event) => { if (longPress.consume()) { event.preventDefault(); event.stopPropagation(); } }}
        aria-label={outgoing ? "Outgoing message" : "Incoming message"}
        className={`relative ${telegram ? "w-full" : "w-fit max-w-full"} min-w-0 rounded-2xl border px-3 py-2 ${contextMenuOnly ? "pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none]" : outgoing ? "pr-9" : "pl-9"} ${visualMedia ? "!px-0" : ""} ${outgoing ? "rounded-br-sm border-emerald-800/70 bg-emerald-950/70" : "rounded-bl-sm border-slate-700/70 bg-slate-800"}`}
      >
        {!message.deleted && <div data-message-menu-edge={outgoing ? "right" : "left"} className={`absolute top-1.5 ${outgoing ? "right-1" : "left-1"}`}>
          <MessageActions message={message} capabilities={capabilities} actions={actions} hideTrigger={contextMenuOnly} open={actionsOpen} onOpenChange={onActionsOpenChange} />
        </div>}
        {source ? <div className={`mb-2 flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-blue-200 ${visualMedia ? "px-3" : ""}`}>
          <Forward size={14} aria-hidden="true" />
          <span>{sourceName ? "Переслано от" : "Пересланное сообщение"}</span>
          {source?.username && /^[a-z0-9_]+$/i.test(source.username) ? <a href={`https://t.me/${source.username}${Number.isSafeInteger(source.postId) && source.postId! > 0 ? `/${source.postId}` : ""}`} target="_blank" rel="noreferrer" className="min-w-0 hover:underline">{sourceLabel}</a> : sourceLabel}
        </div> : null}
        {message.forwarded ? <p className="mb-1 text-xs text-blue-200">Forwarded {message.forwarded}</p> : null}
        {message.replyTo ? <blockquote className="mb-2 min-w-0 border-l-2 border-blue-400 pl-2 text-xs text-blue-200"><span className="block font-medium">{message.replyTo.author}</span><button type="button" disabled={!actions?.onJumpToReply} onClick={() => actions?.onJumpToReply?.(message.replyTo!.id)} className="line-clamp-3 break-words text-left [overflow-wrap:anywhere]">{message.replyTo.text}</button></blockquote> : null}
        {message.mediaBeforeText && <div className="mb-2">{media}</div>}
        {message.caption}
        {hasText && <div className={`whitespace-pre-wrap break-words text-neutral-100 [overflow-wrap:anywhere] ${telegram ? "text-[13px] leading-[16px]" : "text-sm leading-relaxed"} ${visualMedia ? "px-3" : ""}`}>{message.deleted ? "Message deleted" : message.content ?? (message.text || (!message.attachments?.length ? "Unsupported message" : ""))}{" "}{metadata}</div>}
        {!message.mediaBeforeText && media}
        {!hasText && <div className="mt-1 text-right">{metadata}</div>}
        {message.notice}
        {!message.deleted && message.reactions?.length ? <div className="mt-2 flex flex-wrap gap-1">{message.reactions.map((reaction) => <button type="button" key={reaction.emoji} disabled={!capabilities.canReact || !actions?.onReact} onClick={() => actions?.onReact?.(message)} className={`min-h-8 rounded-full px-2 py-0.5 text-xs ${reaction.chosen ? "bg-blue-800" : "bg-white/10"}`} aria-label={`${reaction.displayEmoji ?? (reaction.emoji.startsWith("custom:") ? "Custom reaction" : reaction.emoji)}: ${reaction.count}${reaction.chosen ? ", your reaction" : ""}`}>{reaction.iconPresentation ? <IconAvatar icon={reaction.iconPresentation} label={reaction.displayEmoji ?? "Premium reaction"} decorative bordered={false} size="xs" className="!h-5 !w-5 !bg-transparent align-middle" /> : reaction.displayEmoji ?? (reaction.emoji.startsWith("custom:") ? "◌" : reaction.emoji)} {reaction.count}</button>)}</div> : null}
        {onRetry ? <Button variant="secondary" className="mt-2" onClick={onRetry}>Retry send</Button> : null}
      </article>
      {hasKeyboard ? <div className="mt-1 grid w-full gap-0.5">
        {message.inlineLinks?.map((row, index, rows) => <div key={index} className="flex gap-0.5">
          {Array.isArray(row) && row.map((link, column) => {
            if (typeof link?.text !== "string") return null;
            const lastRow = index === rows.length - 1;
            const corners = `${lastRow && column === 0 ? "rounded-bl-[12px]" : ""} ${lastRow && column === row.length - 1 ? "rounded-br-[12px]" : ""}`;
            const classes = `relative flex min-h-[34px] min-w-0 flex-1 items-center justify-center gap-1 rounded-md px-5 py-1 text-center text-[12px] font-semibold leading-4 hover:brightness-110 ${corners} ${(link.style && inlineLinkColors[link.style]) || "bg-blue-500/15 text-blue-100"}`;
            const label = <>
              {link.iconPresentation && <IconAvatar icon={link.iconPresentation} decorative label="" size="xs" bordered={false} className="shrink-0 !bg-transparent" />}
              <span className="break-words [overflow-wrap:anywhere]">{link.text}</span>
            </>;
            if (link.telegramOnly) return <span key={column} aria-disabled="true" title="Доступно в Telegram" className={`${classes} opacity-70`}>{label}</span>;
            return typeof link.url === "string" && /^https?:\/\//i.test(link.url)
              ? <a key={column} href={link.url} target="_blank" rel="noreferrer" className={classes} data-telegram-button-style={link.style ?? "default"}>
                  {label}<ArrowUpRight size={12} strokeWidth={2.5} className="absolute right-1 top-1" aria-hidden="true" />
                </a>
              : null;
          })}
        </div>)}
      </div> : null}
      </div>
    </li>
  );
}
