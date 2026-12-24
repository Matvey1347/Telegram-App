"use client";

import { normalizeTelegramPostMediaItems } from "@telegram-system/shared";
import { TelegramPostPreview } from "./telegram-post-workspace-lazy-views";
import type { TelegramPostWorkspaceModel } from "./use-telegram-post-workspace";

type Model = Pick<
  TelegramPostWorkspaceModel,
  | "channelTitle"
  | "channelPhotoUrl"
  | "text"
  | "isReadOnlyTelegramPost"
  | "editingMeta"
  | "customEmojiPacks"
  | "imageUrls"
  | "mediaItems"
  | "buttonRows"
  | "textEditorRef"
  | "setText"
  | "longTextMode"
  | "effectiveCaptionLengthMax"
  | "effectiveMessageLengthMax"
>;

/** The draft as Telegram shows it: one preview for both designs. */
export function ManagedPostPreview({ model }: { model: Model }) {
  const {
    channelTitle,
    channelPhotoUrl,
    text,
    isReadOnlyTelegramPost,
    editingMeta,
    customEmojiPacks,
    imageUrls,
    mediaItems,
    buttonRows,
    textEditorRef,
    setText,
    longTextMode,
    effectiveCaptionLengthMax,
    effectiveMessageLengthMax,
  } = model;
  return (
    <TelegramPostPreview
      channelTitle={channelTitle}
      channelPhotoUrl={channelPhotoUrl}
      text={text}
      formattedHtml={
        isReadOnlyTelegramPost ? editingMeta?.formattedText : null
      }
      customEmojiPacks={customEmojiPacks.data?.packs}
      imageUrls={
        isReadOnlyTelegramPost ? (editingMeta?.imageUrls ?? []) : imageUrls
      }
      mediaItems={
        isReadOnlyTelegramPost
          ? normalizeTelegramPostMediaItems(
              editingMeta?.mediaItems,
              editingMeta?.imageUrls,
            )
          : mediaItems
      }
      hasMedia={editingMeta?.hasMedia}
      engagement={editingMeta?.engagementMetrics}
      buttonRows={buttonRows}
      onTextChange={
        isReadOnlyTelegramPost
          ? null
          : (nextValue) => {
              if (textEditorRef.current) {
                textEditorRef.current.commitExternalChange(nextValue);
                return;
              }
              setText(nextValue);
            }
      }
      onUndo={
        isReadOnlyTelegramPost ? null : () => textEditorRef.current?.undo()
      }
      onRedo={
        isReadOnlyTelegramPost ? null : () => textEditorRef.current?.redo()
      }
      longTextMode={longTextMode}
      captionLengthMax={effectiveCaptionLengthMax}
      messageLengthMax={effectiveMessageLengthMax}
    />
  );
}
