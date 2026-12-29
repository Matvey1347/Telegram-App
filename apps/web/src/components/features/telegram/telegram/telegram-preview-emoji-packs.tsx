"use client";

import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import type {
  TelegramCustomEmojiPackSummary,
  TelegramPostButtonRows,
} from "@telegram-system/shared";
import { telegramChannelsApi } from "@/lib/api";
import { workspaceKeys } from "@/lib/query-keys";

/** Whether the preview needs the packs at all: a post without Premium emoji asks the server nothing. */
export function hasPremiumEmoji(text: string, buttonRows: TelegramPostButtonRows) {
  return (
    /tg:\/\/emoji|<tg-emoji/i.test(text) ||
    buttonRows.some((row) => row.some((button) => Boolean(button.iconCustomEmojiId)))
  );
}

/**
 * Reads the workspace packs for a preview whose page did not pass them. It draws
 * nothing, so the first Premium emoji typed in an editor does not remount the text.
 */
export function PreviewEmojiPacks({
  onPacks,
}: {
  onPacks: (packs: TelegramCustomEmojiPackSummary[]) => void;
}) {
  const { data } = useQuery({
    queryKey: workspaceKeys.telegramCustomEmojiPacks(),
    queryFn: () => telegramChannelsApi.customEmojiPacks(),
    staleTime: 5 * 60_000,
  });
  const packs = data?.packs;
  useEffect(() => {
    if (packs) onPacks(packs);
  }, [onPacks, packs]);
  return null;
}
