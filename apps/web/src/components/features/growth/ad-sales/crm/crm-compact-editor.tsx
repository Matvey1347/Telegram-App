"use client";

import { useQuery } from "@tanstack/react-query";
import type { TelegramCustomEmojiPackSummary } from "@telegram-system/shared";
import { telegramChannelsApi } from "@/lib/api";
import { workspaceKeys } from "@/lib/query-keys";
import { telegramCustomEmojiPreviewHtml, useTelegramCustomEmojiLottie } from "@/components/features/telegram/telegram/telegram-post-preview-content";
import colors from "@/components/chat/telegram-chat-colors.module.css";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Bold, Italic, Underline, Strikethrough, EyeOff, Code, Quote, Type, ChevronsUpDown, FileCode2, Link } from "lucide-react";
import { CrmEmojiPicker } from "./crm-emoji-panel";
import { composerIcon } from "./crm-composer-control";
import { customEmojiToken } from "@/components/features/telegram/telegram/telegram-custom-emoji";
import { renderCrmDraft, serializeCrmDraft } from "./crm-rich-text";
import { useCrmSalesCopy } from "./crm-sales-copy";
import { Button, Input } from "@/components/ui/primitives";
import { useUiText } from "@/i18n/ui-text";

const emptyPacks: TelegramCustomEmojiPackSummary[] = [];

function Action({ label, children, disabled, onClick }: { label: string; children: ReactNode; disabled?: boolean; onClick: () => void }) {
  return <button type="button" aria-label={label} title={label} disabled={disabled} onMouseDown={(event) => event.preventDefault()} onClick={onClick} className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50 ${composerIcon}`}>{children}</button>;
}

export function CrmCompactEditor({ value, onChange, disabled, onExpand, onSubmit, leading, trailing, expanded = false, focusOnMount = false, className, dataAttribute }: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  onExpand?: () => void;
  onSubmit?: () => void;
  leading?: ReactNode;
  trailing?: ReactNode;
  expanded?: boolean;
  focusOnMount?: boolean;
  className?: string;
  dataAttribute?: string;
}) {
  const tx = useUiText();
  const t = useCrmSalesCopy();
  const placeholder = t("crmThread.writeMessage");
  const editor = useRef<HTMLDivElement>(null);
  const selection = useRef<Range | null>(null);
  const lastEmitted = useRef<string | null>(null);
  const composing = useRef(false);
  const [formatOpen, setFormatOpen] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (!editor.current || composing.current || lastEmitted.current === value) return;
    renderCrmDraft(editor.current, value);
    lastEmitted.current = value;
    selection.current = null;
  }, [value]);
  useLayoutEffect(() => {
    const element = editor.current;
    if (!focusOnMount || !element) return;
    element.focus({ preventScroll: true });
    const range = document.createRange();
    range.selectNodeContents(element);
    range.collapse(false);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    selection.current = range.cloneRange();
  }, [focusOnMount]);
  const { data } = useQuery({
    queryKey: workspaceKeys.telegramCustomEmojiPacks(),
    queryFn: () => telegramChannelsApi.customEmojiPacks(),
    enabled: /tg:\/\/emoji\?id=\d+/.test(value),
    staleTime: 5 * 60_000,
  });
  const packs = data?.packs ?? emptyPacks;
  useLayoutEffect(() => {
    if (!packs.length) return;
    const emojis = new Map(packs.flatMap(({ emojis }) => emojis.map((emoji) => [emoji.documentId, emoji])));
    for (const node of editor.current?.querySelectorAll<HTMLElement>("[data-emoji-document-id]") ?? []) {
      const documentId = node.dataset.emojiDocumentId!;
      const emoji = emojis.get(documentId);
      if (!emoji || node.firstElementChild) continue;
      node.innerHTML = telegramCustomEmojiPreviewHtml(node.textContent ?? emoji.alt, documentId, emoji);
    }
  }, [packs, value]);
  useTelegramCustomEmojiLottie(editor, value, packs);
  const remember = () => {
    const range = window.getSelection();
    if (range?.rangeCount && editor.current?.contains(range.anchorNode) && editor.current.contains(range.focusNode)) selection.current = range.getRangeAt(0).cloneRange();
  };
  const commit = () => {
    if (!editor.current) return;
    const next = serializeCrmDraft(editor.current);
    lastEmitted.current = next;
    onChange(next);
    remember();
  };
  const restore = () => {
    const current = window.getSelection();
    if (!current || !selection.current || !editor.current?.contains(selection.current.commonAncestorContainer)) return false;
    current.removeAllRanges(); current.addRange(selection.current); return true;
  };
  const format = (kind: "bold" | "italic" | "underline" | "strike" | "spoiler" | "code" | "codeBlock" | "quote" | "link", url?: string) => {
    if (!restore() || !selection.current || selection.current.collapsed) return;
    const range = selection.current;
    const tag = ({ bold: "STRONG", italic: "EM", underline: "U", strike: "S", spoiler: "SPAN", code: "CODE", codeBlock: "SPAN", quote: "SPAN", link: "SPAN" } as const)[kind];
    const container = range.commonAncestorContainer instanceof HTMLElement ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
    const existing = container?.closest(kind === "quote" ? '[data-quote="true"]' : kind === "codeBlock" ? '[data-code-block]' : kind === "spoiler" ? '[data-marker="||"]' : kind === "link" ? '[data-link]' : tag.toLowerCase());
    if (existing && editor.current?.contains(existing) && range.toString() === existing.textContent) {
      if (kind === "link" && url && existing instanceof HTMLElement) {
        existing.dataset.link = url;
        editor.current.focus(); restore(); commit(); return;
      }
      const replacement = document.createDocumentFragment();
      while (existing.firstChild) replacement.appendChild(existing.firstChild);
      const first = replacement.firstChild, last = replacement.lastChild;
      existing.replaceWith(replacement);
      if (first && last) { range.setStartBefore(first); range.setEndAfter(last); selection.current = range.cloneRange(); }
      editor.current.focus(); restore(); commit(); return;
    }
    const wrapper = document.createElement(tag.toLowerCase());
    if (kind === "codeBlock") { wrapper.dataset.codeBlock = ""; wrapper.className = "my-1 block rounded-md bg-neutral-950 px-2 py-1 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]"; }
    if (kind === "spoiler") { wrapper.dataset.marker = "||"; wrapper.className = "rounded bg-neutral-600 px-0.5"; }
    if (kind === "link" && url) { wrapper.dataset.link = url; wrapper.className = "text-blue-300 underline"; }
    if (kind === "quote") { wrapper.dataset.quote = "true"; wrapper.className = "border-l-2 border-blue-400 pl-2"; }
    const preceding = range.cloneRange();
    preceding.selectNodeContents(editor.current!); preceding.setEnd(range.startContainer, range.startOffset);
    const following = range.cloneRange();
    following.selectNodeContents(editor.current!); following.setStart(range.endContainer, range.endOffset);
    const needsBefore = kind === "quote" && preceding.toString().length > 0 && !preceding.toString().endsWith("\n");
    const needsAfter = kind === "quote" && following.toString().length > 0 && !following.toString().startsWith("\n");
    wrapper.appendChild(range.extractContents()); range.insertNode(wrapper);
    if (needsBefore) wrapper.before(document.createTextNode("\n"));
    if (needsAfter) wrapper.after(document.createTextNode("\n"));
    range.selectNodeContents(wrapper); selection.current = range.cloneRange();
    editor.current?.focus(); restore(); commit();
  };
  const insert = (markup: string) => {
    if (!editor.current) return;
    if (!restore()) { const range = document.createRange(); range.selectNodeContents(editor.current); range.collapse(false); selection.current = range; restore(); }
    const range = selection.current!;
    range.deleteContents();
    const fragment = document.createElement("span"); renderCrmDraft(fragment, markup);
    const nodes = [...fragment.childNodes];
    for (const node of nodes) { range.insertNode(node); range.setStartAfter(node); }
    range.collapse(true);
    if (markup.endsWith("\n")) {
      const tail = range.cloneRange();
      tail.selectNodeContents(editor.current);
      tail.setStart(range.startContainer, range.startOffset);
      const remaining = tail.cloneContents();
      if (!remaining.textContent && !remaining.querySelector("br")) {
        // Contenteditable needs a trailing placeholder so the caret stays after the soft break.
        const placeholder = document.createElement("br");
        placeholder.dataset.crmCaret = "";
        range.insertNode(placeholder);
        range.setStartBefore(placeholder);
        range.collapse(true);
      }
    }
    selection.current = range.cloneRange();
    restore();
    commit();
  };
  return <div>
    {expanded || formatOpen ? <div role="toolbar" aria-label={tx("Message formatting")} className="mb-1 flex flex-wrap gap-1 rounded-lg border border-[color:var(--chat-chrome-border,var(--color-neutral-800))] bg-[color:var(--chat-chrome-bg,var(--color-neutral-900))] px-1">
      <Action label={tx("Bold")} disabled={disabled} onClick={() => format("bold")}><Bold size={17} /></Action>
      <Action label={tx("Italic")} disabled={disabled} onClick={() => format("italic")}><Italic size={17} /></Action>
      <Action label={tx("Underline")} disabled={disabled} onClick={() => format("underline")}><Underline size={17} /></Action>
      <Action label={tx("Strikethrough")} disabled={disabled} onClick={() => format("strike")}><Strikethrough size={17} /></Action>
      <Action label={tx("Spoiler")} disabled={disabled} onClick={() => format("spoiler")}><EyeOff size={17} /></Action>
      <Action label={tx("Code")} disabled={disabled} onClick={() => format("code")}><Code size={17} /></Action>
      <Action label={tx("Code block")} disabled={disabled} onClick={() => format("codeBlock")}><FileCode2 size={17} /></Action>
      <Action label={tx("Quote")} disabled={disabled} onClick={() => format("quote")}><Quote size={17} /></Action>
      <Action label={t("crmThread.insertLink")} disabled={disabled} onClick={() => {
        remember();
        const range = selection.current;
        if (!range || range.collapsed) return;
        const ancestor = range.commonAncestorContainer;
        const element = ancestor instanceof HTMLElement ? ancestor : ancestor.parentElement;
        setLink(element?.closest<HTMLElement>("[data-link]")?.dataset.link ?? "");
      }}><Link size={17} /></Action>
      {onExpand && <Action label={tx("More formatting")} disabled={disabled} onClick={onExpand}><ChevronsUpDown size={17} /></Action>}
    </div> : null}
    {link !== null && <div className="mb-2 flex items-center gap-2">
      <Input type="url" aria-label={t("crmThread.linkAddress")} value={link} onChange={(event) => setLink(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") { event.stopPropagation(); setLink(null); editor.current?.focus(); }
        }} className="min-w-0 flex-1" autoFocus />
      <Button type="button" disabled={disabled || !/^(?:https?:\/\/|mailto:)[^\s)]+$/i.test(link.trim())}
        onClick={() => { format("link", link.trim()); setLink(null); }}>{t("crmThread.insertLink")}</Button>
    </div>}
    <div {...(dataAttribute ? { [dataAttribute]: "" } : {})} className={`flex min-w-0 items-center gap-0.5 [&>button]:max-lg:!size-8 ${className ?? ""}`}>
      {leading}
      <div className={`order-1 flex min-w-0 flex-1 items-center rounded-3xl border px-1 [&_button]:max-lg:!size-8 ${colors.editor}`}>
      <div ref={editor} role="textbox" aria-label={tx("Message text")} tabIndex={disabled ? -1 : 0} aria-multiline="true" aria-placeholder={placeholder} aria-disabled={disabled || undefined} contentEditable={!disabled} suppressContentEditableWarning data-placeholder={placeholder} onInput={() => { if (!composing.current) commit(); }} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; commit(); }} onMouseUp={remember} onKeyUp={remember} onBlur={remember} onContextMenu={() => { remember(); if (selection.current && !selection.current.collapsed) setFormatOpen(true); }} onPaste={(event) => {
        event.preventDefault(); remember();
        const text = event.clipboardData.getData("text/plain");
        insert(text);
      }} onDrop={(event) => { event.preventDefault(); remember(); insert(event.dataTransfer.getData("text/plain")); }} onKeyDown={(event) => {
        if (event.key === "Enter") {
          if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
          event.preventDefault();
          if (disabled) return;
          if (event.shiftKey || !onSubmit) {
            remember();
            insert("\n");
          } else if (!event.repeat) {
            onSubmit();
          }
          return;
        }
        if ((event.metaKey || event.ctrlKey) && !event.shiftKey && ["b", "i"].includes(event.key.toLowerCase())) { event.preventDefault(); remember(); format(event.key.toLowerCase() === "b" ? "bold" : "italic"); }
      }} className={`telegram-preview-text ${expanded ? "min-h-40 max-h-[45dvh]" : "min-h-10 max-h-28"} min-w-0 flex-1 overflow-y-auto overscroll-y-contain [overflow-anchor:none] whitespace-pre-wrap break-words px-2 py-2 text-base leading-6 text-[color:var(--chat-editor-text,#fff)] outline-none empty:before:block empty:before:truncate empty:before:pointer-events-none empty:before:text-[color:var(--chat-editor-placeholder,#737373)] empty:before:content-[attr(data-placeholder)] lg:text-sm`} />
      {!expanded && <Action label={tx("Formatting")} disabled={disabled} onClick={() => { remember(); setFormatOpen(!formatOpen); }}><Type size={18} /></Action>}
      <CrmEmojiPicker disabled={disabled} onOpenChange={(open) => { if (open) remember(); }}
        onSelect={(choice) => {
          if (!choice) return;
          insert(choice.documentId ? customEmojiToken({ alt: choice.emoji, documentId: choice.documentId }) : choice.emoji);
          if (window.innerWidth <= 1023) editor.current?.blur();
        }} />
      </div>
      {trailing}
    </div>
  </div>;
}
