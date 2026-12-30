"use client";

import { Plus, X } from "lucide-react";
import { forwardRef, type ChangeEvent, type ClipboardEvent, type KeyboardEvent, type ReactNode, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { authApi, telegramChannelsApi, type TelegramManagedPost, type TelegramManagedPostLinkTarget } from "@/lib/api";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { TelegramInlineKeyboardEditor, TelegramInlineKeyboardSummary } from "./telegram-inline-keyboard-editor";
import { TelegramCustomEmojiPickerModal } from "./telegram-custom-emoji-picker-modal";
import { authKeys, workspaceKeys } from "@/lib/query-keys";
import { customEmojiToken } from "./telegram-custom-emoji";
import type { TelegramCustomEmojiPackSummary } from "@telegram-system/shared";
import type { TelegramPostButtonRows } from "@telegram-system/shared";
import { TelegramTextEditorShortcutsModal } from "./telegram-text-editor-shortcuts-modal";
import { editorCommandDetails, effectiveEditorShortcuts, shortcutFromEvent } from "./telegram-text-editor-shortcuts";
import type { EditorCommandId } from "@telegram-system/shared";
import { editorWrapActions } from "./telegram-text-editor-commands";
import { TelegramTextEditorToolbar } from "./telegram-text-editor-toolbar";
import { telegramPostLinkMarkup } from "./telegram-text-editor-format";
import { Input } from "@/components/ui/primitives";
import { useI18n } from "@/providers/i18n-provider";
import { useAppToast } from "@/providers/toast-provider";
import { useWindowText } from "./use-window-text";
import { FieldLabelScope, useFieldAria } from "@/components/ui/field-frame";

export type TelegramTextEditorProps = {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  characterCountLabel?: (count: number) => string;
  disabled?: boolean;
  rows?: number;
  channelId?: string;
  currentPostId?: string | null;
  enableInternalPostLinks?: boolean;
  internalLinkUsage?: "edit" | "publishNow" | "schedule";
  internalLinkScheduledAt?: string;
  highlightInternalLinkTargetId?: string | null;
  highlightRequestKey?: number;
  availableInternalPosts?: TelegramManagedPost[];
  buttonRows?: TelegramPostButtonRows;
  onButtonRowsChange?: (rows: TelegramPostButtonRows) => void;
  canPublishInlineButtons?: boolean;
  onCheckInlineButtonPublishingAccess?: () => Promise<boolean>;
  /** Enables workspace custom emoji loading after the Premium tab opens. */
  enableCustomEmoji?: boolean;
  customEmojiPacks?: TelegramCustomEmojiPackSummary[];
  onManageCustomEmojiPacks?: () => void;
  singleRowToolbar?: boolean;
  renderEmojiPicker?: (options: { onSelect: (emoji: string) => void; onClose: () => void }) => ReactNode;
};

export type TelegramTextEditorHandle = {
  undo: () => void;
  redo: () => void;
  commitExternalChange: (nextValue: string) => void;
};

type EditorSnapshot = {
  value: string;
  selectionStart: number;
  selectionEnd: number;
};

export const TelegramTextEditor = forwardRef<TelegramTextEditorHandle, TelegramTextEditorProps>(function TelegramTextEditor({ value, onChange, placeholder, characterCountLabel, disabled, rows = 12, channelId, currentPostId, enableInternalPostLinks = false, internalLinkUsage = "publishNow", internalLinkScheduledAt, highlightInternalLinkTargetId, highlightRequestKey = 0, availableInternalPosts, buttonRows = [], onButtonRowsChange, canPublishInlineButtons = true, onCheckInlineButtonPublishingAccess, enableCustomEmoji = false, customEmojiPacks, onManageCustomEmojiPacks, singleRowToolbar = false, renderEmojiPicker }, ref) {
  const { t, ensureNamespaces } = useI18n();
  const { say } = useWindowText();
  const fieldAria = useFieldAria({});
  const { pushToast } = useAppToast();
  useEffect(() => {
    void ensureNamespaces(["telegram/posts/editor"]);
  }, [ensureNamespaces]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const inlineImageInputRef = useRef<HTMLInputElement>(null);
  const highlightedSelectionRef = useRef<{
    start: number;
    end: number;
    requestKey: number;
  } | null>(null);
  const handledHighlightRequestKeyRef = useRef(0);
  const linkSelectionRef = useRef({ start: 0, end: 0 });
  const undoStackRef = useRef<EditorSnapshot[]>([]);
  const redoStackRef = useRef<EditorSnapshot[]>([]);
  const lastKnownValueRef = useRef(value);
  const [linkEditorOpen, setLinkEditorOpen] = useState(false);
  const [buttonsEditorOpen, setButtonsEditorOpen] = useState(false);
  const [customEmojiPickerOpen, setCustomEmojiPickerOpen] = useState(false);
  const [premiumEmojiRequested, setPremiumEmojiRequested] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [pullQuoteAuthorOpen, setPullQuoteAuthorOpen] = useState(false);
  const [pullQuoteAuthor, setPullQuoteAuthor] = useState("");
  const [linkUrl, setLinkUrl] = useState("https://");
  const [linkError, setLinkError] = useState("");
  const [linkMode, setLinkMode] = useState<"external" | "internal">(enableInternalPostLinks && channelId ? "internal" : "external");
  const [insertingImage, setInsertingImage] = useState(false);
  const [internalSearch, setInternalSearch] = useState("");
  const internalLinksEnabled = enableInternalPostLinks && Boolean(channelId);
  const customEmojiEnabled = enableCustomEmoji;
  const meQuery = useQuery({ queryKey: authKeys.me(), queryFn: authApi.me });
  const shortcuts = effectiveEditorShortcuts(meQuery.data?.user.editorShortcuts);
  const customEmojiPacksQuery = useQuery({
    queryKey: workspaceKeys.telegramCustomEmojiPacks(),
    queryFn: () => telegramChannelsApi.customEmojiPacks(),
    enabled: customEmojiEnabled && (customEmojiPickerOpen || buttonsEditorOpen) && premiumEmojiRequested && !customEmojiPacks,
  });
  const effectiveCustomEmojiPacks = customEmojiPacks ?? customEmojiPacksQuery.data?.packs ?? [];
  const localLinkTargets = useCallback((): TelegramManagedPostLinkTarget[] => {
    if (!availableInternalPosts?.length || !channelId) return [];
    const normalizedSearch = internalSearch.trim().toLowerCase();
    return availableInternalPosts
      .filter((post) => post.telegramChannelId === channelId)
      .filter((post) => post.id !== currentPostId)
      .filter((post) => (normalizedSearch ? post.title.toLowerCase().includes(normalizedSearch) : true))
      .sort((left, right) => {
        const updated = right.updatedAt.localeCompare(left.updatedAt);
        return updated || left.title.localeCompare(right.title);
      })
      .slice(0, 30)
      .map((post) => ({
        id: post.id,
        title: post.title,
        icon: post.icon ?? null,
        status: post.status,
        telegramRemoteStatus: post.telegramRemoteStatus,
        groupId: post.groupId ?? null,
        groupTitle: post.group?.title ?? null,
        telegramChannelId: post.telegramChannelId,
        telegramChannelTitle: "",
        publishedAt: post.publishedAt ?? null,
        primaryTelegramMessageUrl: post.telegramMessageUrls[0] ?? null,
      }));
  }, [availableInternalPosts, channelId, currentPostId, internalSearch]);
  const linkTargets = useQuery({
    queryKey: ["telegram-managed-post-link-targets", channelId, internalSearch, currentPostId, internalLinkUsage, internalLinkScheduledAt],
    queryFn: () =>
      telegramChannelsApi.managedPostLinkTargets(channelId!, {
        search: internalSearch.trim() || undefined,
        excludePostId: currentPostId || undefined,
        usage: internalLinkUsage,
        scheduledAt: internalLinkScheduledAt,
        limit: 30,
      }),
    enabled: !availableInternalPosts && linkEditorOpen && linkMode === "internal" && internalLinksEnabled,
  });
  const effectiveLinkTargets = availableInternalPosts ? localLinkTargets() : linkTargets.data || [];
  const scrollTextareaToSelection = useCallback(
    (textarea: HTMLTextAreaElement, start: number, selectionText: string) => {
      const style = window.getComputedStyle(textarea);
      const mirror = document.createElement("div");
      const marker = document.createElement("span");
      mirror.setAttribute("aria-hidden", "true");
      mirror.style.position = "absolute";
      mirror.style.visibility = "hidden";
      mirror.style.pointerEvents = "none";
      mirror.style.whiteSpace = "pre-wrap";
      mirror.style.wordBreak = "break-word";
      mirror.style.overflowWrap = "anywhere";
      mirror.style.boxSizing = style.boxSizing;
      mirror.style.width = `${textarea.clientWidth}px`;
      mirror.style.padding = style.padding;
      mirror.style.border = style.border;
      mirror.style.font = style.font;
      mirror.style.fontFamily = style.fontFamily;
      mirror.style.fontSize = style.fontSize;
      mirror.style.fontWeight = style.fontWeight;
      mirror.style.fontStyle = style.fontStyle;
      mirror.style.letterSpacing = style.letterSpacing;
      mirror.style.lineHeight = style.lineHeight;
      mirror.style.textTransform = style.textTransform;
      mirror.style.textIndent = style.textIndent;
      mirror.style.tabSize = style.tabSize;
      mirror.style.textRendering = style.textRendering;
      mirror.style.webkitTextSizeAdjust = style.webkitTextSizeAdjust;
      mirror.textContent = value.slice(0, start);
      marker.textContent = selectionText || "\u200b";
      mirror.appendChild(marker);
      document.body.appendChild(mirror);
      const selectionTop = marker.offsetTop;
      const lineHeight = Number.parseFloat(style.lineHeight) || 24;
      textarea.scrollTop = Math.max(selectionTop - textarea.clientHeight / 2 + lineHeight * 1.5, 0);
      document.body.removeChild(mirror);
    },
    [value],
  );

  const focusInternalLinkInText = useCallback(
    (targetId: string, requestKey: number) => {
      const textarea = textareaRef.current;
      if (!textarea) return;
      const escapedTargetId = targetId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const pattern = new RegExp(String.raw`\[[^\]\n]+\]\(tg-post:${escapedTargetId}\)`, "g");
      const match = pattern.exec(value);
      if (!match || match.index == null) return;
      const start = match.index;
      const end = start + match[0].length;
      highlightedSelectionRef.current = { start, end, requestKey };
      scrollTextareaToSelection(textarea, start, match[0]);
      textarea.focus();
      textarea.setSelectionRange(start, end);
      requestAnimationFrame(() => {
        textarea.focus();
        textarea.setSelectionRange(start, end);
      });
    },
    [scrollTextareaToSelection, value],
  );

  /* eslint-disable react-hooks/refs -- reset editor history when a parent hydrates a different value */
  if (lastKnownValueRef.current !== value) {
    lastKnownValueRef.current = value;
    undoStackRef.current = [];
    redoStackRef.current = [];
  }
  /* eslint-enable react-hooks/refs */

  useEffect(() => {
    if (!highlightInternalLinkTargetId || !highlightRequestKey) return;
    if (handledHighlightRequestKeyRef.current === highlightRequestKey) return;
    handledHighlightRequestKeyRef.current = highlightRequestKey;
    focusInternalLinkInText(highlightInternalLinkTargetId, highlightRequestKey);
  }, [focusInternalLinkInText, highlightInternalLinkTargetId, highlightRequestKey]);

  const currentSnapshot = (): EditorSnapshot => {
    const textarea = textareaRef.current;
    return {
      value,
      selectionStart: textarea?.selectionStart ?? value.length,
      selectionEnd: textarea?.selectionEnd ?? value.length,
    };
  };

  const restoreSelection = (start: number, end = start) => {
    requestAnimationFrame(() => {
      const textarea = textareaRef.current;
      if (!textarea) return;
      textarea.focus();
      textarea.setSelectionRange(start, end);
    });
  };

  const commitValue = (nextValue: string, nextSelectionStart?: number, nextSelectionEnd = nextSelectionStart) => {
    if (nextValue === value) return;
    undoStackRef.current.push(currentSnapshot());
    redoStackRef.current = [];
    lastKnownValueRef.current = nextValue;
    onChange(nextValue);
    if (nextSelectionStart !== undefined) {
      restoreSelection(nextSelectionStart, nextSelectionEnd);
    }
  };

  const undo = () => {
    const previous = undoStackRef.current.pop();
    if (!previous) return;
    redoStackRef.current.push(currentSnapshot());
    lastKnownValueRef.current = previous.value;
    onChange(previous.value);
    restoreSelection(previous.selectionStart, previous.selectionEnd);
  };

  const redo = () => {
    const next = redoStackRef.current.pop();
    if (!next) return;
    undoStackRef.current.push(currentSnapshot());
    lastKnownValueRef.current = next.value;
    onChange(next.value);
    restoreSelection(next.selectionStart, next.selectionEnd);
  };

  const commitExternalChange = useCallback(
    (nextValue: string) => {
      if (nextValue === value) return;
      undoStackRef.current.push(currentSnapshot());
      redoStackRef.current = [];
      lastKnownValueRef.current = nextValue;
      onChange(nextValue);
    },
    [onChange, value],
  );

  useImperativeHandle(
    ref,
    () => ({
      undo,
      redo,
      commitExternalChange,
    }),
    [commitExternalChange, redo, undo],
  );

  const replaceSelection = (before: string, after: string, placeholder: string) => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selection = value.slice(start, end);
    const content = selection || placeholder;
    const selectionIsWrapped = selection.startsWith(before) && selection.endsWith(after) && selection.length >= before.length + after.length;
    if (selectionIsWrapped) {
      const unwrapped = selection.slice(before.length, selection.length - after.length);
      commitValue(`${value.slice(0, start)}${unwrapped}${value.slice(end)}`, start, start + unwrapped.length);
      return;
    }
    const isWrapped = start >= before.length && value.slice(start - before.length, start) === before && value.slice(end, end + after.length) === after;
    if (isWrapped) {
      const nextValue = `${value.slice(0, start - before.length)}${content}${value.slice(end + after.length)}`;
      const selectionStart = start - before.length;
      commitValue(nextValue, selectionStart, selectionStart + content.length);
      return;
    }
    const nextValue = `${value.slice(0, start)}${before}${content}${after}${value.slice(end)}`;
    const selectionStart = start + before.length;
    commitValue(nextValue, selectionStart, selectionStart + content.length);
  };

  const prefixLines = (prefix: string) => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const lineStart = value.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
    const nextLine = value.indexOf("\n", end);
    const lineEnd = nextLine === -1 ? value.length : nextLine;
    const selectedLines = value.slice(lineStart, lineEnd) || t("telegram.posts.editorComponents.format.quote");
    const lines = selectedLines.split("\n");
    const allPrefixed = lines.every((line) => line.startsWith(prefix));
    const replacement = lines.map((line) => (allPrefixed ? line.slice(prefix.length) : `${prefix}${line}`)).join("\n");
    commitValue(`${value.slice(0, lineStart)}${replacement}${value.slice(lineEnd)}`, lineStart, lineStart + replacement.length);
  };

  const insertRichBlock = (before: string, placeholder: string, after = "") => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selected = value.slice(start, end) || placeholder;
    if (selected.startsWith(before) && selected.endsWith(after) && selected.length >= before.length + after.length) {
      const unwrapped = selected.slice(before.length, selected.length - after.length);
      commitValue(`${value.slice(0, start)}${unwrapped}${value.slice(end)}`, start, start + unwrapped.length);
      return;
    }
    const block = `${before}${selected}${after}`;
    const needsLeadingBreak = start > 0 && !value.slice(0, start).endsWith("\n\n");
    const needsTrailingBreak = end < value.length && !value.slice(end).startsWith("\n\n");
    const insertion = `${needsLeadingBreak ? "\n\n" : ""}${block}${needsTrailingBreak ? "\n\n" : ""}`;
    commitValue(`${value.slice(0, start)}${insertion}${value.slice(end)}`, start + (needsLeadingBreak ? 2 : 0), start + (needsLeadingBreak ? 2 : 0) + block.length);
  };

  const insertLink = () => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    linkSelectionRef.current = {
      start: textarea.selectionStart,
      end: textarea.selectionEnd,
    };
    setLinkUrl("https://");
    setLinkMode(internalLinksEnabled ? "internal" : "external");
    setInternalSearch("");
    setLinkError("");
    setLinkEditorOpen(true);
  };

  const insertCustomEmoji = (emoji: TelegramCustomEmojiPackSummary["emojis"][number]) => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const token = customEmojiToken(emoji);
    commitValue(`${value.slice(0, start)}${token}${value.slice(end)}`, start + token.length);
    setCustomEmojiPickerOpen(false);
  };

  const applyInternalLink = (target: TelegramManagedPostLinkTarget) => {
    const { start, end } = linkSelectionRef.current;
    const selected = value.slice(start, end) || target.title;
    const markup = telegramPostLinkMarkup(selected, target);
    commitValue(`${value.slice(0, start)}${markup}${value.slice(end)}`, start, start + markup.length);
    setLinkEditorOpen(false);
    setLinkError("");
  };

  const applyLink = () => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const { start, end } = linkSelectionRef.current;
    const selected = value.slice(start, end) || t("telegram.posts.editorComponents.link.textPlaceholder");
    let normalizedHref: string;
    try {
      const url = new URL(linkUrl.trim());
      if (!["http:", "https:"].includes(url.protocol) || !url.hostname.includes(".")) {
        throw new Error("Invalid URL");
      }
      normalizedHref = url.toString();
    } catch {
      setLinkError(t("telegram.posts.editorComponents.link.invalidUrl"));
      return;
    }
    const markup = `[${selected}](${normalizedHref})`;
    commitValue(`${value.slice(0, start)}${markup}${value.slice(end)}`, start, start + markup.length);
    setLinkEditorOpen(false);
    setLinkError("");
  };

  const executeCommand = (command: EditorCommandId) => {
    const action = editorWrapActions.find((candidate) => candidate.id === command);
    if (action) {
      const placeholders: Partial<Record<EditorCommandId, string>> = {
        bold: t("telegram.posts.editorComponents.placeholders.bold"),
        italic: t("telegram.posts.editorComponents.placeholders.italic"),
        underline: t("telegram.posts.editorComponents.placeholders.underline"),
        strikethrough: t("telegram.posts.editorComponents.placeholders.strikethrough"),
        spoiler: t("telegram.posts.editorComponents.placeholders.spoiler"),
        inlineCode: t("telegram.posts.editorComponents.placeholders.inlineCode"),
      };
      replaceSelection(action.before, action.after, placeholders[action.id]!);
      return;
    }
    if (command === "codeBlock") replaceSelection("```\n", "\n```", t("telegram.posts.editorComponents.placeholders.codeBlock"));
    else if (command === "quote") prefixLines("> ");
    else if (command === "pullQuote") insertRichBlock(":::pullquote\n", t("telegram.posts.editorComponents.format.pullQuote"), "\n:::");
    else if (command === "heading") prefixLines("# ");
    else if (command === "bulletedList") prefixLines("- ");
    else if (command === "numberedList") prefixLines("1. ");
    else if (command === "table") insertRichBlock(":::table header\n| ", t("telegram.posts.editorComponents.placeholders.tableHeaders"), ` |\n| ${t("telegram.posts.editorComponents.placeholders.tableCells")} |\n:::`);
    else if (command === "formula") replaceSelection("$$", "$$", t("telegram.posts.editorComponents.placeholders.formula"));
    else if (command === "link") insertLink();
    else if (command === "emoji") setCustomEmojiPickerOpen(true);
    else if (command === "buttons") setButtonsEditorOpen(true);
  };

  const applyHeading = (level: number) => prefixLines(`${"#".repeat(level)} `);

  const applyPullQuoteWithAuthor = () => {
    const author = pullQuoteAuthor.trim().replaceAll('"', "'");
    insertRichBlock(`:::pullquote${author ? ` credit="${author}"` : ""}\n`, t("telegram.posts.editorComponents.format.pullQuote"), "\n:::");
    setPullQuoteAuthorOpen(false);
    setPullQuoteAuthor("");
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!(event.ctrlKey || event.metaKey)) return;
    const key = event.key.toLowerCase();
    if (key === "z") {
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
    } else if (key === "y") {
      event.preventDefault();
      redo();
    } else {
      const shortcut = shortcutFromEvent(event.nativeEvent);
      const command = editorCommandDetails.find((candidate) => shortcuts[candidate.id] === shortcut);
      if (command) {
        event.preventDefault();
        executeCommand(command.id);
      }
    }
  };

  const insertImagesAtSelection = async (files: File[]) => {
    const supportedFiles = files.filter(
      (file) => file.type.startsWith("image/") && file.type !== "image/gif",
    );
    if (!supportedFiles.length || disabled || insertingImage) return;
    const textarea = textareaRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    setInsertingImage(true);
    try {
      const uploaded = await Promise.all(
        supportedFiles.map((file) => telegramChannelsApi.uploadManagedPostMedia(file)),
      );
      const images = uploaded.filter((item) => item.kind === "PHOTO");
      if (!images.length) throw new Error(say("channelWindows.post.imageUnsupported"));
      const blocks = images.map((item) => `![Image](${item.url})`).join("\n\n");
      const current = lastKnownValueRef.current;
      const insertion = `${start > 0 && !current.slice(0, start).endsWith("\n\n") ? "\n\n" : ""}${blocks}${end < current.length && !current.slice(end).startsWith("\n\n") ? "\n\n" : ""}`;
      commitValue(
        `${current.slice(0, start)}${insertion}${current.slice(end)}`,
        start + insertion.length,
      );
      pushToast(say("channelWindows.post.imageInserted"), "success");
    } catch (error) {
      pushToast(
        error instanceof Error && !("isAxiosError" in error) ? error.message : say("channelWindows.post.imageFailed"),
        "error",
      );
    } finally {
      setInsertingImage(false);
    }
  };

  const handlePaste = async (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(event.clipboardData.files).filter((file) => file.type.startsWith("image/"));
    if (!files.length || disabled || insertingImage) return;
    event.preventDefault();
    await insertImagesAtSelection(files);
  };

  const handleInlineImageSelect = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    await insertImagesAtSelection(files);
  };

  const insertEmojiMarkup = (emoji: string) => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    commitValue(`${value.slice(0, start)}${emoji}${value.slice(end)}`, start + emoji.length);
    setCustomEmojiPickerOpen(false);
  };

  return (
    <div className="relative overflow-visible rounded-lg border border-neutral-700 bg-neutral-900 focus-within:border-neutral-700 focus-within:ring-0">
      <TelegramTextEditorToolbar
        disabled={disabled || insertingImage}
        hasButtons={Boolean(onButtonRowsChange)}
        singleRow={singleRowToolbar}
        onCommand={executeCommand}
        onHeading={applyHeading}
        onPullQuoteWithAuthor={() => {
          setPullQuoteAuthor("");
          setPullQuoteAuthorOpen(true);
        }}
        onConfigure={() => setShortcutsOpen(true)}
        onInsertImage={() => inlineImageInputRef.current?.click()}
      />
      <input
        ref={inlineImageInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        className="sr-only"
        onChange={handleInlineImageSelect}
      />
      {onButtonRowsChange ? <TelegramInlineKeyboardEditor buttonRows={buttonRows} onChange={onButtonRowsChange} disabled={disabled} open={buttonsEditorOpen} onOpenChange={setButtonsEditorOpen} canPublishInlineButtons={canPublishInlineButtons} onCheckPublishingAccess={onCheckInlineButtonPublishingAccess} customEmojiPacks={effectiveCustomEmojiPacks} onPremiumEmojiPickerOpen={() => setPremiumEmojiRequested(true)} premiumEmojiLoading={customEmojiPacksQuery.isLoading} premiumEmojiError={customEmojiPacksQuery.isError} onRetryPremiumEmoji={() => void customEmojiPacksQuery.refetch()} /> : null}
      {renderEmojiPicker ? customEmojiPickerOpen && renderEmojiPicker({ onClose: () => setCustomEmojiPickerOpen(false), onSelect: insertEmojiMarkup }) : <TelegramCustomEmojiPickerModal
        open={customEmojiPickerOpen}
        onClose={() => setCustomEmojiPickerOpen(false)}
        packs={effectiveCustomEmojiPacks}
        onSelect={insertCustomEmoji}
        onSelectStandard={insertEmojiMarkup}
        onManage={onManageCustomEmojiPacks}
        onPremiumTabOpen={() => setPremiumEmojiRequested(true)}
        premiumLoading={customEmojiPacksQuery.isLoading}
        premiumError={customEmojiPacksQuery.isError}
        onRetryPremium={() => void customEmojiPacksQuery.refetch()}
      />}
      <TelegramTextEditorShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      {/* The panels are not the field around the editor: its name, necessity and error stay with the text. */}
      <FieldLabelScope>
      {pullQuoteAuthorOpen ? (
        <div className="absolute left-2 right-2 top-12 z-30 rounded-lg border border-neutral-700 bg-neutral-950 p-3 shadow-2xl">
          <p className="text-sm font-medium text-white">{t("telegram.posts.editorComponents.format.pullQuoteWithAuthor")}</p>
          <p className="mt-1 text-xs text-neutral-400">{t("telegram.posts.editorComponents.pullQuote.authorHelp")}</p>
          <div className="mt-3 flex gap-2">
            <Input
              autoFocus
              value={pullQuoteAuthor}
              onChange={(event) => setPullQuoteAuthor(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") applyPullQuoteWithAuthor();
                if (event.key === "Escape") setPullQuoteAuthorOpen(false);
              }}
              aria-label={t("telegram.posts.editorComponents.pullQuote.authorPlaceholder")}
              placeholder={t("telegram.posts.editorComponents.pullQuote.authorPlaceholder")}
              className="min-w-0 flex-1"
            />
            <button type="button" onClick={applyPullQuoteWithAuthor} className="inline-flex shrink-0 items-center whitespace-nowrap rounded-md bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-500">
              {t("telegram.posts.editorComponents.actions.insert")}
            </button>
          </div>
        </div>
      ) : null}
      {linkEditorOpen ? (
        <div className="absolute left-2 right-2 top-12 z-30 rounded-lg border border-neutral-700 bg-neutral-950 p-3 shadow-2xl">
          <div className="mb-2 flex items-center justify-between gap-3">
            <p className="text-sm font-medium text-white">{t("telegram.posts.editorComponents.format.insertLink")}</p>
            <button type="button" onClick={() => setLinkEditorOpen(false)} className="rounded-md p-1 text-neutral-400 hover:bg-neutral-800 hover:text-white" aria-label={t("telegram.posts.editorComponents.link.close")}>
              <X size={15} />
            </button>
          </div>
          {internalLinksEnabled ? (
            <div className="mb-3 flex rounded-md bg-neutral-900 p-1 text-xs">
              <button type="button" onClick={() => setLinkMode("external")} className={`flex-1 rounded px-3 py-1.5 ${linkMode === "external" ? "bg-blue-600 text-white" : "text-neutral-400 hover:text-white"}`}>
                {t("telegram.posts.editorComponents.link.external")}
              </button>
              <button type="button" onClick={() => setLinkMode("internal")} className={`flex-1 rounded px-3 py-1.5 ${linkMode === "internal" ? "bg-blue-600 text-white" : "text-neutral-400 hover:text-white"}`}>
                {t("telegram.posts.editorComponents.link.internal")}
              </button>
            </div>
          ) : null}
          {linkMode === "external" ? (
            <>
              <div className="flex gap-2">
                <Input
                  autoFocus
                  type="url"
                  aria-label={t("telegram.posts.editorComponents.link.external")}
                  value={linkUrl}
                  onChange={(event) => {
                    setLinkUrl(event.target.value);
                    setLinkError("");
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      applyLink();
                    }
                    if (event.key === "Escape") setLinkEditorOpen(false);
                  }}
                  placeholder="https://example.com"
                  className="min-w-0 flex-1"
                />
                <button type="button" onClick={applyLink} className="inline-flex items-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500">
                  <Plus size={16} aria-hidden="true" />
                  {t("telegram.posts.editorComponents.actions.add")}
                </button>
              </div>
              {linkError ? <p className="mt-2 text-xs text-red-400">{linkError}</p> : null}
            </>
          ) : (
            <div>
              <Input
                autoFocus
                type="search"
                value={internalSearch}
                onChange={(event) => setInternalSearch(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") setLinkEditorOpen(false);
                }}
                aria-label={t("telegram.posts.editorComponents.link.searchPosts")}
                placeholder={t("telegram.posts.editorComponents.link.searchPosts")}
              />
              <div className="mt-2 max-h-64 space-y-1 overflow-y-auto">
                {!availableInternalPosts && linkTargets.isLoading ? <p className="px-2 py-3 text-xs text-neutral-400">{t("telegram.posts.editorComponents.link.loadingPosts")}</p> : null}
                {!availableInternalPosts && linkTargets.isError ? <p className="px-2 py-3 text-xs text-red-400">{t("telegram.posts.editorComponents.link.loadError")}</p> : null}
                {effectiveLinkTargets.map((target) => (
                  <button key={target.id} type="button" onClick={() => applyInternalLink(target)} className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left hover:bg-neutral-800">
                    {target.iconPresentation ? (
                      <IconAvatar icon={target.iconPresentation} label={target.title} size="xs" bordered={false} className="!bg-transparent" />
                    ) : (
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-neutral-800 text-xs" aria-hidden="true">
                        {target.status === "PUBLISHED" ? "✅" : target.status === "SCHEDULED" ? "🕒" : target.status === "FAILED" ? "⚠️" : "📝"}
                      </span>
                    )}
                    <span className="min-w-0 flex-1 truncate text-sm text-white">{target.title}</span>
                    <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] ${target.status === "PUBLISHED" ? "bg-emerald-950 text-emerald-300" : "bg-amber-950 text-amber-300"}`} title={target.status === "PUBLISHED" ? t("telegram.posts.editorComponents.link.ready") : t("telegram.posts.editorComponents.link.unpublishedWarning")}>
                      {target.status === "PUBLISHED" ? t("telegram.posts.editorComponents.status.published") : target.status === "SCHEDULED" ? t("telegram.posts.editorComponents.status.scheduled") : target.status === "FAILED" ? t("telegram.posts.editorComponents.status.failed") : t("telegram.posts.editorComponents.status.draft")}
                    </span>
                  </button>
                ))}
                {(!availableInternalPosts && !linkTargets.isLoading && !effectiveLinkTargets.length) || (availableInternalPosts && !effectiveLinkTargets.length) ? <p className="px-2 py-3 text-xs text-neutral-500">{t("telegram.posts.editorComponents.link.noMatches")}</p> : null}
              </div>
            </div>
          )}
        </div>
      ) : null}
      </FieldLabelScope>
      <textarea
        ref={textareaRef}
        {...fieldAria}
        rows={rows}
        value={value}
        disabled={disabled}
        spellCheck={false}
        onMouseDown={() => {
          highlightedSelectionRef.current = null;
        }}
        onChange={(event) => commitValue(event.target.value)}
        onPaste={(event) => void handlePaste(event)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder ?? t("telegram.posts.editorComponents.text.placeholder")}
        className="block w-full resize-y bg-transparent px-4 py-3 text-sm leading-6 text-white outline-none ring-0 focus:outline-none focus:ring-0 focus-visible:outline-none focus-visible:ring-0 placeholder:text-neutral-500 disabled:opacity-50"
      />
      {onButtonRowsChange ? <TelegramInlineKeyboardSummary rows={buttonRows} disabled={disabled} onEdit={() => setButtonsEditorOpen(true)} /> : null}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-800 px-3 py-1.5 text-[11px] text-neutral-500">
        <span>
          {characterCountLabel?.(value.length) ??
            t("telegram.posts.editorComponents.text.characterCount", {
              count: value.length,
            })}
        </span>
      </div>
    </div>
  );
});
