"use client";


import { ArrowUpRight } from "lucide-react";
import type { TelegramCustomEmojiPackSummary, TelegramPostButtonRows } from "@telegram-system/shared";
import { TelegramCustomEmojiRenderer } from "./telegram-custom-emoji";

export function TelegramInlineKeyboardPreview({
  buttonRows,
  customEmojiPacks = [],
}: {
  buttonRows: TelegramPostButtonRows;
  customEmojiPacks?: TelegramCustomEmojiPackSummary[];
}) {
  const rows = buttonRows
    .map((row) => row.filter((button) => button.text.trim() && button.url.trim()))
    .filter((row) => row.length);
  if (!rows.length) return null;
  const customEmojiById = new Map(
    customEmojiPacks.flatMap((pack) =>
      pack.emojis.map((emoji) => [emoji.documentId, emoji] as const),
    ),
  );
  return (
    <div className="min-w-0 space-y-1" data-testid="telegram-inline-keyboard-preview">
      {rows.map((row, rowIndex) => (
        <div className="flex gap-1" key={`row-${rowIndex}`}>
          {row.map((button, buttonIndex) => (
            <button
              key={`button-${rowIndex}-${buttonIndex}`}
              type="button"
              onClick={(event) => event.preventDefault()}
              data-style={button.style}
              className={`telegram-inline-button min-w-0 flex-1 ${row.length > 2 ? "px-1.5" : "px-3"} py-2.5 text-center text-[15px] font-medium leading-tight`}
              title={button.text}
            >
              <span className="flex min-w-0 items-center justify-center gap-1">
                {button.iconCustomEmojiId && customEmojiById.get(button.iconCustomEmojiId) ? (
                  <TelegramCustomEmojiRenderer
                    emoji={customEmojiById.get(button.iconCustomEmojiId)!}
                    className="h-5 w-5 shrink-0"
                  />
                ) : null}
                <span className="min-w-0 [overflow-wrap:anywhere]">{button.text.replace(/!\[([^\]\r\n]*)\]\(tg:\/\/emoji\?id=[0-9]+\)/g, "$1")}</span>
              </span>
              <ArrowUpRight size={11} aria-hidden="true" className="absolute right-1.5 top-1.5" />
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
