"use client";

import { ChevronRight, Eye, ImageIcon, MessageCircle } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import {
  TelegramPreviewChat,
  TelegramPreviewMessage,
} from "./telegram-post-preview-chat";
import { TelegramInlineKeyboardPreview } from "./telegram-inline-keyboard-preview";
import {
  normalizeTelegramPostMediaItems,
  type TelegramPostButtonRows,
  type TelegramPostMediaItem,
} from "@telegram-system/shared";
import type { TelegramCustomEmojiPackSummary } from "@telegram-system/shared";
import { TelegramPostEngagement } from "./telegram-post-engagement";
import type { TelegramPostEngagementMetrics } from "@telegram-system/shared";
import { normalizeTelegramFormattedHtml } from "./telegram-formatted-html";
import { telegramPreviewPlainText } from "./telegram-post-preview-markup";
import { useI18n } from "@/providers/i18n-provider";
import { TelegramPostMediaPreview } from "./telegram-post-media-preview";
import { EditableTelegramPreviewText } from "./editable-telegram-preview-text";
import {
  handlePreviewContentClick,
  RenderedPreviewText,
  TELEGRAM_PREVIEW_TEXT_CLASS,
  useRetainedCustomEmojiPacks,
} from "./telegram-post-preview-content";
import { hasPremiumEmoji, PreviewEmojiPacks } from "./telegram-preview-emoji-packs";
export { EditableTelegramPreviewText } from "./editable-telegram-preview-text";

type TelegramPostPreviewProps = {
  channelTitle: string;
  channelPhotoUrl?: string | null;
  text: string;
  plainText?: string | null;
  formattedHtml?: string | null;
  imageUrls: string[];
  mediaPreview?: ReactNode;
  mediaItems?: TelegramPostMediaItem[];
  hasMedia?: boolean;
  engagement?:
    | TelegramPostEngagementMetrics
    | TelegramPostEngagementMetrics[]
    | null;
  onTextChange?: ((value: string) => void) | null;
  onUndo?: (() => void) | null;
  onRedo?: (() => void) | null;
  longTextMode?: "IMAGES_THEN_TEXT" | "CAPTION_THEN_TEXT";
  captionLengthMax?: number;
  messageLengthMax?: number;
  buttonRows?: TelegramPostButtonRows;
  /** Without them the preview reads the packs itself, and only for a post with Premium emoji. */
  customEmojiPacks?: TelegramCustomEmojiPackSummary[];
  compact?: boolean;
  fitContent?: boolean;
  /** Replaces the channel pill above the post. */
  header?: ReactNode;
  /** When the post went out. Without it the preview shows the current time and no date. */
  publishedAt?: string | null;
};
export function TelegramPostPreview({
  channelTitle,
  channelPhotoUrl,
  text,
  plainText,
  formattedHtml,
  imageUrls,
  mediaPreview,
  mediaItems,
  hasMedia = false,
  engagement,
  onTextChange,
  onUndo,
  onRedo,
  longTextMode = "IMAGES_THEN_TEXT",
  captionLengthMax = 1024,
  messageLengthMax = 4096,
  buttonRows = [],
  customEmojiPacks,
  compact = false,
  fitContent,
  header,
  publishedAt,
}: TelegramPostPreviewProps) {
  const { ensureNamespaces, locale, t } = useI18n();
  useEffect(() => {
    void ensureNamespaces(["telegram/posts/editor"]);
  }, [ensureNamespaces]);
  const [loadedPacks, setLoadedPacks] =
    useState<TelegramCustomEmojiPackSummary[]>();
  const resolvedCustomEmojiPacks = useRetainedCustomEmojiPacks(
    customEmojiPacks ?? loadedPacks,
  );
  const resolvedMediaItems = normalizeTelegramPostMediaItems(
    mediaItems,
    imageUrls,
  );
  const hasContent = text.trim() || resolvedMediaItems.length || hasMedia;
  const visibleTextLength = (plainText ?? telegramPreviewPlainText(text))
    .length;
  const parsedPublishedAt = publishedAt ? new Date(publishedAt) : null;
  const publishedDate =
    parsedPublishedAt && !Number.isNaN(parsedPublishedAt.getTime())
      ? parsedPublishedAt
      : null;
  const time = new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(publishedDate ?? new Date());
  const messages =
    resolvedMediaItems.length && visibleTextLength > captionLengthMax
      ? longTextMode === "CAPTION_THEN_TEXT"
        ? (() => {
            const [caption, remainderText] = splitPreviewTextOnce(
              text,
              captionLengthMax,
            );
            const remainder = splitPreviewText(remainderText, messageLengthMax);
            return [
              { text: caption, mediaItems: resolvedMediaItems },
              ...remainder.map((part) => ({ text: part, mediaItems: [] })),
            ];
          })()
        : [
            { text: "", mediaItems: resolvedMediaItems },
            ...splitPreviewText(text, messageLengthMax).map((part) => ({
              text: part,
              mediaItems: [],
            })),
          ]
      : resolvedMediaItems.length
        ? [{ text, mediaItems: resolvedMediaItems }]
        : visibleTextLength > messageLengthMax
          ? splitPreviewText(text, messageLengthMax).map((part) => ({
              text: part,
              mediaItems: [],
            }))
          : [{ text, mediaItems: [] }];
  const previewEditable = Boolean(onTextChange && messages.length === 1);

  return (
    <aside className="min-w-0">
      {!customEmojiPacks && hasPremiumEmoji(text, buttonRows) ? (
        <PreviewEmojiPacks onPacks={setLoadedPacks} />
      ) : null}
      <div className={compact ? undefined : "sticky top-4"}>
        <TelegramPreviewChat
          channelTitle={channelTitle}
          channelPhotoUrl={channelPhotoUrl}
          compact={compact}
          fitContent={fitContent}
          header={header}
        >
          {hasContent ? (
            <div className="max-w-full space-y-2">
              {publishedDate ? (
                <p className="telegram-preview-date mx-auto w-fit rounded-full px-2.5 py-0.5 text-xs font-medium">
                  {new Intl.DateTimeFormat(locale, {
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                  }).format(publishedDate)}
                </p>
              ) : null}
              {hasMedia && !resolvedMediaItems.length ? (
                <TelegramPreviewMessage wide>
                  <div className="telegram-message-meta flex min-h-28 items-center justify-center gap-2 px-3 text-sm">
                    <ImageIcon size={18} />{" "}
                    {t("telegram.posts.editorComponents.preview.mediaAttached")}
                  </div>
                </TelegramPreviewMessage>
              ) : null}
              {messages.map((message, index) => (
                <TelegramMessageBubble
                  key={index}
                  text={message.text}
                  formattedHtml={index === 0 ? formattedHtml : null}
                  mediaItems={message.mediaItems}
                  mediaPreview={index === 0 ? mediaPreview : undefined}
                  time={time}
                  editable={previewEditable && index === 0}
                  onTextChange={
                    previewEditable && index === 0
                      ? onTextChange || undefined
                      : undefined
                  }
                  onUndo={
                    previewEditable && index === 0
                      ? onUndo || undefined
                      : undefined
                  }
                  onRedo={
                    previewEditable && index === 0
                      ? onRedo || undefined
                      : undefined
                  }
                  customEmojiPacks={resolvedCustomEmojiPacks}
                  below={
                    index === messages.length - 1 ? (
                      <TelegramInlineKeyboardPreview
                        buttonRows={buttonRows}
                        customEmojiPacks={resolvedCustomEmojiPacks}
                      />
                    ) : null
                  }
                />
              ))}
              {engagement &&
              (Array.isArray(engagement) ? engagement.length : true) ? (
                <TelegramPostEngagement engagement={engagement} />
              ) : null}
            </div>
          ) : (
            <div
              className={`flex items-center justify-center px-8 text-center text-sm font-medium text-[#1d3a29] ${compact ? "min-h-24" : "min-h-[360px]"}`}
            >
              {t("telegram.posts.editorComponents.preview.empty")}
            </div>
          )}
        </TelegramPreviewChat>
      </div>
    </aside>
  );
}
function TelegramMessageBubble({
  mediaPreview,
  text,
  formattedHtml,
  mediaItems,
  time,
  editable = false,
  onTextChange,
  onUndo,
  onRedo,
  customEmojiPacks = [],
  below,
}: {
  text: string;
  formattedHtml?: string | null;
  mediaItems: TelegramPostMediaItem[];
  mediaPreview?: ReactNode;
  time: string;
  editable?: boolean;
  onTextChange?: (value: string) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  customEmojiPacks?: TelegramCustomEmojiPackSummary[];
  below?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <TelegramPreviewMessage
      wide={Boolean(mediaPreview || mediaItems.length)}
      below={below}
    >
      {mediaPreview ??
        (mediaItems.length ? (
          <TelegramPostMediaPreview mediaItems={mediaItems} />
        ) : null)}
      {text.trim() ? (
        <div
          className={
            mediaItems.length ? "px-4 pb-2.5 pt-2.5" : "px-3.5 pb-2.5 pt-3"
          }
        >
          {editable && onTextChange ? (
            <EditableTelegramPreviewText
              value={text}
              formattedHtml={formattedHtml}
              customEmojiPacks={customEmojiPacks}
              onChange={onTextChange}
              onUndo={onUndo}
              onRedo={onRedo}
            />
          ) : formattedHtml &&
            !/tg-emoji|tg:\/\/emoji/i.test(`${formattedHtml}\n${text}`) ? (
            <div
              className={TELEGRAM_PREVIEW_TEXT_CLASS}
              dangerouslySetInnerHTML={{
                __html: normalizeTelegramFormattedHtml(
                  formattedHtml,
                  t("telegram.posts.editorComponents.preview.copyCode"),
                ),
              }}
              onClick={handlePreviewContentClick}
            />
          ) : (
            <RenderedPreviewText
              text={text}
              customEmojiPacks={customEmojiPacks}
            />
          )}
          <MessageMeta time={time} />
        </div>
      ) : (
        <div className="px-3 py-1.5">
          <MessageMeta time={time} />
        </div>
      )}
      <div className="telegram-message-comment flex items-center justify-between gap-4 px-3.5 py-2.5 text-sm font-medium">
        <span className="flex items-center gap-2">
          <MessageCircle size={17} />
          {t("telegram.posts.editorComponents.preview.leaveComment")}
        </span>
        <ChevronRight size={18} />
      </div>
    </TelegramPreviewMessage>
  );
}
function MessageMeta({ time }: { time: string }) {
  return (
    <div className="telegram-message-meta mt-1 flex items-center justify-end gap-1 text-[11px]">
      <Eye size={12} />
      <span>1</span>
      <span>{time}</span>
    </div>
  );
}
function splitPreviewText(rawText: string, maxLength: number): string[] {
  const parts: string[] = [];
  let remaining = rawText.trim();
  while (remaining) {
    const [current, next] = splitPreviewTextOnce(remaining, maxLength);
    parts.push(current);
    if (!next) break;
    remaining = next;
  }
  return parts.length ? parts : [rawText];
}
function splitPreviewTextOnce(
  rawText: string,
  maxLength: number,
): [string, string] {
  if (telegramPreviewPlainText(rawText).length <= maxLength) {
    return [rawText, ""];
  }
  const boundaries = new Set<number>();
  for (const match of rawText.matchAll(/\n\s*\n/g)) {
    boundaries.add((match.index || 0) + match[0].length);
  }
  for (const match of rawText.matchAll(/[.!?…](?:["'»”)]*)\s+/g)) {
    boundaries.add((match.index || 0) + match[0].length);
  }
  for (const match of rawText.matchAll(/\n|\s+/g)) {
    boundaries.add((match.index || 0) + match[0].length);
  }
  const splitAt = [...boundaries]
    .sort((a, b) => b - a)
    .find((position) => {
      const candidate = rawText.slice(0, position).trimEnd();
      return (
        telegramPreviewPlainText(candidate).length <= maxLength &&
        hasBalancedPreviewMarkup(candidate)
      );
    });
  const fallbackAt = splitAt ?? findHardPreviewSplit(rawText, maxLength);
  if (!fallbackAt) return [rawText, ""];
  return [
    rawText.slice(0, fallbackAt).trimEnd(),
    rawText.slice(fallbackAt).trimStart(),
  ];
}
function findHardPreviewSplit(rawText: string, maxLength: number) {
  for (let position = rawText.length; position > 0; position -= 1) {
    const candidate = rawText.slice(0, position).trimEnd();
    if (
      candidate &&
      telegramPreviewPlainText(candidate).length <= maxLength &&
      hasBalancedPreviewMarkup(candidate)
    ) {
      return position;
    }
  }
  return 0;
}
function hasBalancedPreviewMarkup(value: string) {
  if ((value.match(/```/g) || []).length % 2 !== 0) return false;
  const withoutFenced = value.replace(/```[\s\S]*?```/g, "");
  if ((withoutFenced.match(/`/g) || []).length % 2 !== 0) return false;
  return ["**", "__", "++", "~~", "||"].every((marker) => {
    let count = 0;
    let cursor = 0;
    while ((cursor = withoutFenced.indexOf(marker, cursor)) !== -1) {
      count += 1;
      cursor += marker.length;
    }
    return count % 2 === 0;
  });
}
