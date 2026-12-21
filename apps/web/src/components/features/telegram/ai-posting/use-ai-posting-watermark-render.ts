"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";

export type AiPostingWatermarkRenderSettings = {
  enabled: boolean;
  size: number;
  opacity: number;
  x: number;
  y: number;
  glass?: boolean;
};

/**
 * The picture exactly as Telegram will show it: the API renders the real watermark (the same renderer as the published
 * image) for the current settings. Changes are debounced so dragging does not render on every pixel.
 */
export function useAiPostingWatermarkRender({
  channelId,
  runId,
  index,
  active,
  settings,
  delayMs = 350,
}: {
  channelId?: string;
  runId: string;
  index: number;
  /** False when there is nothing to render (no photo, no original, watermark preview off). */
  active: boolean;
  settings?: AiPostingWatermarkRenderSettings;
  delayMs?: number;
}) {
  const wanted = settings
    ? JSON.stringify([settings.enabled, settings.size, settings.opacity, settings.x, settings.y, settings.glass === true])
    : "";
  const [settled, setSettled] = useState(wanted);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(wanted), delayMs);
    return () => clearTimeout(timer);
  }, [wanted, delayMs]);
  const query = useQuery({
    queryKey: ["ai-posting-watermark-render", channelId, runId, index, settled],
    enabled: Boolean(channelId && active && settled && settings?.enabled),
    placeholderData: keepPreviousData,
    staleTime: 10 * 60_000,
    retry: false,
    queryFn: async () => {
      const [enabled, size, opacity, x, y, glass] = JSON.parse(settled) as [boolean, number, number, number, number, boolean];
      const { data } = await api.post<{ imageUrl: string }>(
        `/telegram-channels/${channelId}/ai-posting/test-runs/${runId}/watermark-preview`,
        { index, enabled, size, opacity, x, y, glass },
      );
      return data.imageUrl;
    },
  });
  return { renderedUrl: query.data ?? null, rendering: query.isFetching || wanted !== settled };
}
