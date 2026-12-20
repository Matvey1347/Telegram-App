import { useState } from "react";
import colors from "./telegram-chat-colors.module.css";
import type { ChatMessage } from "./types";

/** Telegram-style reply quote: accent bar, clamped quoted text, jump or expand. */
export function ReplyQuote({ reply, telegram, onJump }: {
  reply: NonNullable<ChatMessage["replyTo"]>;
  telegram: boolean;
  onJump?: (id: string) => boolean | void;
}) {
  const [expanded, setExpanded] = useState(false);
  return <blockquote className={`mb-2 min-w-0 border-l-[3px] pl-2 text-xs ${telegram ? colors.quote : "border-blue-400 text-blue-200"}`}>
    {reply.author ? <span className="block truncate font-medium">{reply.author}</span> : null}
    <button type="button" aria-expanded={expanded}
      onClick={() => { if (onJump?.(reply.id) === false || !onJump) setExpanded(!expanded); }}
      className={`${expanded ? "" : "line-clamp-3"} block w-full break-words text-left [overflow-wrap:anywhere]`}>{reply.text}</button>
  </blockquote>;
}
