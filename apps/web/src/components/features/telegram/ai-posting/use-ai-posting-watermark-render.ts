"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";

export type AiPostingWatermarkRenderSettings = {
  enabled: boolean;
  size: number;
  opacity: number;
  x: number;
  y: number;
  glass?: boolean;
  look?: string;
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
  sourceKey,
  settings,
  delayMs = 350,
}: {
  channelId?: string;
  runId: string;
  index: number;
  /** False when there is nothing to render (no photo, no original, watermark preview off). */
  active: boolean;
  /** Identity of the photo and the avatar being rendered, so a regenerated image or a new avatar is never served from cache. */
  sourceKey: string;
  settings?: AiPostingWatermarkRenderSettings;
  delayMs?: number;
}) {
  const wanted = settings
    ? JSON.stringify([settings.enabled, settings.size, settings.opacity, settings.x, settings.y, settings.glass === true, settings.look ?? "auto"])
    : "";
  const [settled, setSettled] = useState(wanted);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(wanted), delayMs);
    return () => clearTimeout(timer);
  }, [wanted, delayMs]);
  const prefix = ["ai-posting-watermark-render", channelId, runId, index, sourceKey];
  const query = useQuery({
    queryKey: [...prefix, settled],
    enabled: Boolean(channelId && active && settled && settings?.enabled),
    // Keep the previous render only while the settings of the same photo change (never across photos).
    placeholderData: (previous, previousQuery) =>
      previousQuery && prefix.every((part, at) => previousQuery.queryKey[at] === part) ? previous : undefined,
    staleTime: 10 * 60_000,
    retry: false,
    queryFn: async () => {
      const [enabled, size, opacity, x, y, glass, look] = JSON.parse(settled) as [boolean, number, number, number, number, boolean, string];
      const { data } = await api.post<{ imageUrl: string }>(
        `/telegram-channels/${channelId}/ai-posting/test-runs/${runId}/watermark-preview`,
        { index, enabled, size, opacity, x, y, glass, look },
      );
      return data.imageUrl;
    },
  });
  const live = active && settings?.enabled === true;
  return { renderedUrl: live ? query.data ?? null : null, rendering: live && (query.isFetching || wanted !== settled) };
}

/** A 53-bit fingerprint of a whole string (an avatar data URL), so two different avatars never share a cache key. */
export function fingerprintAiPostingSource(text: string) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${text.length}:${(h2 >>> 0).toString(36)}${(h1 >>> 0).toString(36)}`;
}
