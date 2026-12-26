"use client";

import { useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { FileUp, Link2, LoaderCircle, Plus, Upload, X } from "lucide-react";
import {
  inferTelegramPostMediaKind,
  type TelegramPostMediaItem,
  type TelegramPostMediaKind,
} from "@telegram-system/shared";
import { telegramChannelsApi } from "@/lib/api";
import { useAppToast } from "@/providers/toast-provider";
import { Button, FormField, Input } from "@/components/ui/primitives";
import channelWindows from "@/i18n/locales/en/channel-windows";
import { interpolateTranslation, type TranslationValues } from "@/i18n/types";
import { useOptionalI18n } from "@/providers/i18n-provider";
import type { WindowTextKey } from "./use-window-text";

const kindText = {
  PHOTO: "channelWindows.post.kindPhoto",
  VIDEO: "channelWindows.post.kindVideo",
  ANIMATION: "channelWindows.post.kindAnimation",
} as const satisfies Record<TelegramPostMediaKind, string>;

export function TelegramPostMediaUpload({
  value,
  onChange,
  disabled,
  readOnly,
  compact,
  allowedKinds,
  maxItems,
  maxFileSizeBytes = 20 * 1024 * 1024,
  label,
  dropAreaLabel,
  dropPrompt,
  browseLabel,
  sizeHint,
  removeLabel,
  uploadingLabel,
  urlPlaceholder,
  addLabel,
  limitHint,
  showUrlInput = true,
  onUploadingChange,
}: {
  value: TelegramPostMediaItem[];
  onChange: (items: TelegramPostMediaItem[]) => void;
  disabled?: boolean;
  readOnly?: boolean;
  compact?: boolean;
  allowedKinds?: TelegramPostMediaKind[];
  maxItems?: number;
  maxFileSizeBytes?: number;
  label?: string;
  dropAreaLabel?: string;
  dropPrompt?: string;
  browseLabel?: string;
  sizeHint?: string;
  removeLabel?: string;
  uploadingLabel?: string;
  urlPlaceholder?: string;
  addLabel?: string;
  limitHint?: (count: number) => string;
  showUrlInput?: boolean;
  onUploadingChange?: (uploading: boolean) => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [url, setUrl] = useState("");
  const { pushToast } = useAppToast();
  const translate = useOptionalI18n()?.t;
  const say = (key: WindowTextKey, values?: TranslationValues) =>
    translate?.(key, values) ?? interpolateTranslation(channelWindows[key], values);
  const maxFileSizeMb = Math.round(maxFileSizeBytes / (1024 * 1024));
  const locked = disabled || uploading;
  const itemLimit = Math.min(maxItems ?? 10, 10);
  const allowsKind = (kind: TelegramPostMediaKind) =>
    !allowedKinds || allowedKinds.includes(kind);

  const append = (items: TelegramPostMediaItem[]) => {
    if (items.some((item) => !allowsKind(item.kind))) {
      pushToast(say("channelWindows.post.typeRefused"), "error");
      return;
    }
    const next = [...value, ...items].slice(0, itemLimit);
    if (next.some((item) => item.kind === "ANIMATION") && next.length > 1) {
      pushToast(
        say("channelWindows.post.gifAlone"),
        "error",
      );
      return;
    }
    onChange(next);
  };

  const uploadFiles = async (files: File[]) => {
    if (!files.length) return;
    if (files.some((file) => file.size > maxFileSizeBytes)) {
      pushToast(
        say("channelWindows.post.tooBig", { count: maxFileSizeMb }),
        "error",
      );
      return;
    }
    if (
      files.some((file) => {
        const kind = inferTelegramPostMediaKind(file.name, file.type);
        return !kind || !allowsKind(kind);
      })
    ) {
      pushToast(
        allowedKinds?.length === 1 && allowedKinds[0] === "PHOTO"
          ? say("channelWindows.post.photosOnly")
          : say("channelWindows.post.unsupported"),
        "error",
      );
      return;
    }
    setUploading(true);
    onUploadingChange?.(true);
    try {
      const uploaded: TelegramPostMediaItem[] = [];
      for (const file of files.slice(0, itemLimit - value.length)) {
        uploaded.push(await telegramChannelsApi.uploadManagedPostMedia(file));
      }
      append(uploaded);
    } catch {
      pushToast(
        say("channelWindows.post.uploadFailed", { count: maxFileSizeMb }),
        "error",
      );
    } finally {
      setUploading(false);
      onUploadingChange?.(false);
    }
  };

  const addUrl = () => {
    try {
      const parsed = new URL(url.trim());
      if (!["http:", "https:"].includes(parsed.protocol)) throw new Error();
      const normalizedUrl = parsed.toString();
      const kind = inferTelegramPostMediaKind(normalizedUrl);
      if (!kind) {
        pushToast(
          say("channelWindows.post.unknownUrl"),
          "error",
        );
        return;
      }
      append([{ kind, url: normalizedUrl }]);
      setUrl("");
    } catch {
      pushToast(say("channelWindows.post.badUrl"), "error");
    }
  };

  const pasteFiles = (event: ClipboardEvent<HTMLElement>) => {
    if (locked || value.length >= itemLimit) return;
    const clipboard = event.clipboardData;
    const files = Array.from(clipboard.files).length
      ? Array.from(clipboard.files)
      : Array.from(clipboard.items)
          .filter((item) => item.kind === "file")
          .map((item) => item.getAsFile())
          .filter((file): file is File => Boolean(file));
    if (!files.length) return;
    event.preventDefault();
    void uploadFiles(files);
  };

  const dropFiles = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setDragging(false);
    if (locked || value.length >= itemLimit) return;
    void uploadFiles(Array.from(event.dataTransfer.files));
  };

  return (
    <FormField label={label ?? say("channelWindows.post.media")}>
      {!readOnly ? (
        <div className="space-y-2">
          <div
            role="region"
            aria-label={dropAreaLabel ?? say("channelWindows.post.mediaArea")}
            className={`flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-5 text-center transition ${
              dragging
                ? "border-blue-500 bg-blue-950/30 text-white"
                : "border-neutral-700 text-neutral-300 hover:border-blue-600"
            } ${compact ? "min-h-20" : "min-h-28"}`}
            onPaste={pasteFiles}
            onDragEnter={() => setDragging(true)}
            onDragLeave={() => setDragging(false)}
            onDragOver={(event) => event.preventDefault()}
            onDrop={dropFiles}
            tabIndex={locked || value.length >= itemLimit ? -1 : 0}
          >
            <span className="inline-flex items-center gap-2 text-sm font-medium">
              {uploading ? (
                <LoaderCircle className="animate-spin" size={18} />
              ) : (
                <FileUp size={18} />
              )}
              {uploading
                ? (uploadingLabel ?? say("channelWindows.post.mediaUploading"))
                : (dropPrompt ?? say("channelWindows.post.mediaDrop"))}
            </span>
            <button
              type="button"
              disabled={locked || value.length >= itemLimit}
              onClick={() => inputRef.current?.click()}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-blue-500/70 bg-blue-600/15 px-4 text-sm font-medium text-blue-200 transition hover:bg-blue-600/30 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Upload size={14} /> {browseLabel ?? say("channelWindows.post.mediaBrowse")}
            </button>
            <span className="text-xs text-neutral-500">
              {sizeHint ?? say("channelWindows.post.mediaSize")}
            </span>
            <input
              ref={inputRef}
              type="file"
              className="sr-only"
              accept={
                allowedKinds?.length === 1 && allowedKinds[0] === "PHOTO"
                  ? "image/jpeg,image/png,image/webp"
                  : "image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm"
              }
              multiple
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                event.target.value = "";
                void uploadFiles(files);
              }}
            />
          </div>
          {showUrlInput ? (
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder={urlPlaceholder ?? say("channelWindows.post.mediaUrl")}
                disabled={locked}
              />
              <Button
                type="button"
                variant="secondary"
                onClick={addUrl}
                disabled={locked || !url.trim()}
              >
                <span className="inline-flex items-center gap-1.5">
                  <Link2 size={15} />
                  {addLabel ?? say("channelWindows.post.mediaAdd")}
                </span>
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
      {value.length ? (
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {value.map((item, index) => (
            <div
              key={`${item.kind}-${item.url}-${index}`}
              className="group relative aspect-square overflow-hidden rounded-lg border border-neutral-700 bg-black"
            >
              <MediaThumbnail item={item} />
              <span className="absolute bottom-1 left-1 rounded bg-black/75 px-1.5 py-0.5 text-[10px] text-white">
                {say(kindText[item.kind])}
              </span>
              {!readOnly ? (
                <button
                  type="button"
                  aria-label={removeLabel ?? say("channelWindows.post.mediaRemove")}
                  disabled={locked}
                  onClick={() =>
                    onChange(value.filter((_, position) => position !== index))
                  }
                  className="absolute right-1 top-1 rounded bg-black/75 p-1 text-white opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
                >
                  <X size={14} />
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      {!readOnly && value.length < itemLimit ? (
        <p className="mt-1 text-xs text-neutral-500">
          <Plus size={11} className="mr-1 inline" />
          {limitHint?.(itemLimit) ?? say("channelWindows.post.mediaLimit", { count: itemLimit })}
        </p>
      ) : null}
    </FormField>
  );
}

function MediaThumbnail({ item }: { item: TelegramPostMediaItem }) {
  if (item.kind === "PHOTO" || item.mimeType === "image/gif") {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={item.url} alt="" className="h-full w-full object-cover" />;
  }
  return (
    <video
      src={item.url}
      className="h-full w-full object-cover"
      muted
      playsInline
      preload="metadata"
    />
  );
}
