import { Fragment, type ReactNode } from "react";
import type { ResolvedEmoji } from "@telegram-system/shared";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { trimMessageUrl } from "./crm-message-url";
import { useUiText } from "@/i18n/ui-text";

type Entity = { type: string; offset: number; length: number; url?: string; language?: string; documentId?: string };
export function chatEntities(value: unknown, text: string): Entity[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 100).filter((item): item is Entity => !!item && typeof item === "object" && typeof item.type === "string" && Number.isSafeInteger(item.offset) && Number.isSafeInteger(item.length) && item.offset >= 0 && item.length > 0 && item.offset + item.length <= text.length);
}
export function withDetectedChatLinks(text: string, value: unknown): Entity[] {
  const entities = chatEntities(value, text);
  for (const match of text.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
    const address = trimMessageUrl(match[0]);
    const offset = match.index;
    if (!address || entities.some((entity) => (entity.type === "url" || entity.type === "textUrl") && entity.offset < offset + address.length && entity.offset + entity.length > offset)) continue;
    entities.push({ type: "url", offset, length: address.length });
  }
  return entities;
}
const safeLink = (value: string) => /^(https?:\/\/|mailto:)/i.test(value) && !/[\u0000-\u001f]/.test(value);
function Spoiler({ children }: { children: ReactNode }) {
  const tx = useUiText();
  return <span tabIndex={0} aria-label={tx("Spoiler; focus or hover to reveal")} className="rounded bg-neutral-600 text-transparent hover:text-neutral-100 focus:text-neutral-100">{children}</span>;
}
function wrap(entity: Entity, content: ReactNode, original: string, icon?: ResolvedEmoji): ReactNode {
  switch (entity.type) {
    case "customEmoji": return icon
      ? <IconAvatar icon={icon} label={original} size="xs" bordered={false} className="!inline-flex !size-[1.15em] !bg-transparent align-text-bottom" />
      : content;
    case "bold": return <strong>{content}</strong>;
    case "italic": return <em>{content}</em>;
    case "underline": return <u>{content}</u>;
    case "strike": return <s>{content}</s>;
    case "code": case "pre": return <code className="rounded bg-black/20 px-1 font-mono">{content}</code>;
    case "blockquote": return <span className="border-l-2 border-blue-400 pl-2">{content}</span>;
    case "spoiler": return <Spoiler>{content}</Spoiler>;
    case "textUrl": case "url": { const url = entity.type === "url" ? original : entity.url; return url && safeLink(url) ? <a href={url} target="_blank" rel="noopener noreferrer" className="text-blue-300 underline">{content}</a> : content; }
    default: return content;
  }
}
/** JS slice uses Telegram's UTF-16 offsets; text never becomes trusted HTML. */
export function renderChatEntities(text: string, value: unknown, assets?: Record<string, ResolvedEmoji>) {
  const entities = chatEntities(value, text);
  const boundaries = [...new Set([0, text.length, ...entities.flatMap((e) => [e.offset, e.offset + e.length])])].sort((a, b) => a - b);
  return boundaries.slice(0, -1).map((start, index) => {
    const end = boundaries[index + 1]; let content: ReactNode = text.slice(start, end);
    for (const entity of entities.filter((e) => e.offset <= start && e.offset + e.length >= end).reverse()) {
      const icon = entity.offset === start && entity.offset + entity.length === end && entity.documentId
        ? assets?.[entity.documentId] : undefined;
      content = wrap(entity, content, text.slice(entity.offset, entity.offset + entity.length), icon);
    }
    return <Fragment key={start}>{content}</Fragment>;
  });
}

const escapeMarkup = (text: string) => text.replace(/[\\`*_[\]()#+~|>:]/g, "\\$&");
const inlineMarkers: Record<string, [string, string]> = {
  bold: ["**", "**"], italic: ["__", "__"], underline: ["++", "++"],
  strike: ["~~", "~~"], code: ["`", "`"], spoiler: ["||", "||"],
};

function inlineEditorMarkup(text: string, entities: Entity[], start: number, end: number) {
  if (start === end) return "";
  const inline = entities.flatMap((entity) => {
    if (entity.offset >= end || entity.offset + entity.length <= start) return [];
    const marker = Object.hasOwn(inlineMarkers, entity.type) ? inlineMarkers[entity.type] : undefined;
    const pair = marker ?? (entity.type === "textUrl" && entity.url && safeLink(entity.url)
      ? ["[", `](${entity.url})`] : undefined);
    return pair ? [{ start: Math.max(start, entity.offset), end: Math.min(end, entity.offset + entity.length), pair }] : [];
  }).sort((a, b) => a.start - b.start || b.end - a.end);
  const emoji = new Map(entities.flatMap((entity) =>
    entity.type === "customEmoji" && entity.offset >= start && entity.offset + entity.length <= end &&
      typeof entity.documentId === "string" && /^\d{1,20}$/.test(entity.documentId)
      ? [[entity.offset, { end: entity.offset + entity.length, id: entity.documentId }] as const] : [],
  ));
  let output = "";
  let emojiEnd = start;
  for (let position = start; position <= end; position++) {
    for (const item of inline.filter((item) => item.end === position).reverse()) output += item.pair[1];
    for (const item of inline.filter((item) => item.start === position)) output += item.pair[0];
    const custom = emoji.get(position);
    if (custom) {
      const fallback = text.slice(position, custom.end).replace(/[\[\]\n]/g, "");
      output += `![${fallback}](tg://emoji?id=${custom.id})`;
      emojiEnd = custom.end;
    } else if (position < end && position >= emojiEnd) output += escapeMarkup(text[position]);
  }
  return output;
}

/** Construct block syntax first so inline entities spanning a quote stay visible on both sides. */
export function messageEditorMarkup(text: string, value: unknown) {
  const entities = chatEntities(value, text);
  const inline = (start: number, end: number) => {
    let position = start;
    return text.slice(start, end).split("\n").map((line) => {
      const markup = inlineEditorMarkup(text, entities, position, position + line.length);
      position += line.length + 1;
      return markup;
    }).join("\n");
  };
  let position = 0;
  let output = "";
  for (const block of entities.filter(({ type }) => type === "blockquote" || type === "pre").sort((a, b) => a.offset - b.offset)) {
    if (block.offset < position) continue;
    const end = block.offset + block.length;
    const bodyEnd = text[end - 1] === "\n" ? end - 1 : end;
    output += inline(position, block.offset);
    if (output && !output.endsWith("\n")) output += "\n";
    if (block.type === "blockquote") output += `:::quote\n${inline(block.offset, bodyEnd)}\n:::`;
    else {
      const language = block.language?.replace(/[^a-z0-9_+#-]/gi, "") ?? "";
      output += `\`\`\`${language}\n${text.slice(block.offset, bodyEnd)}\`\`\``;
    }
    if (end > bodyEnd || (end < text.length && text[end] !== "\n")) output += "\n";
    position = end;
  }
  return output + inline(position, text.length);
}
