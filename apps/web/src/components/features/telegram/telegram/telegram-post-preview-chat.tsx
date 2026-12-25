"use client";

import { Forward } from "lucide-react";
import type { ReactNode } from "react";
import { TelegramEntityAvatar } from "./telegram-entity-avatar";
import { useI18n } from "@/providers/i18n-provider";

/** The phone-like chat screen around previewed messages: wallpaper and channel capsule. */
export function TelegramPreviewChat({
  channelTitle,
  channelPhotoUrl,
  compact = false,
  fitContent = false,
  header,
  children,
}: {
  channelTitle: string;
  channelPhotoUrl?: string | null;
  compact?: boolean;
  /** No minimum height: the screen is as tall as its messages. */
  fitContent?: boolean;
  /** Replaces the channel pill, e.g. with a card's own title row. */
  header?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div
      className={`telegram-preview-wallpaper overflow-hidden rounded-xl ${compact ? "p-2.5" : fitContent ? "p-3" : "min-h-[460px] p-3"}`}
    >
      {header ?? (
        <div className="telegram-preview-header mx-auto flex w-fit max-w-full items-center gap-2 rounded-full py-1 pl-1 pr-4">
          <TelegramEntityAvatar
            imageUrl={channelPhotoUrl}
            kind="channel"
            alt={channelTitle}
            size="sm"
          />
          <div className="min-w-0 leading-tight">
            <p className="truncate text-sm font-semibold">{channelTitle}</p>
            <small className="block text-xs">
              {t("telegram.posts.editorComponents.preview.channel")}
            </small>
          </div>
        </div>
      )}
      <div className={compact ? "pt-2.5" : "pt-4"}>{children}</div>
    </div>
  );
}

/** One white bubble with its tail. `below` is laid out under it at the same width. */
export function TelegramPreviewMessage({
  wide = false,
  below,
  children,
}: {
  wide?: boolean;
  below?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="telegram-message" data-wide={wide}>
      <div className="telegram-message-shell">
        <div className="telegram-message-bubble">{children}</div>
      </div>
      <span className="telegram-message-forward" aria-hidden="true">
        <Forward size={17} />
      </span>
      {below}
    </div>
  );
}
