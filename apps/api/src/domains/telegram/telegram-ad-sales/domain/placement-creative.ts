import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { normalizeTelegramPostMediaItems } from '@telegram-system/shared';
import { parseTelegramHtml } from '@api/telegram/shared/markup/telegram-html-parser';
import { telegramMarkupToHtml } from '@api/telegram/shared/markup/telegram-markup';

export const clearPlacementCreative = {
  creativeKey: null,
  creativeSnapshot: Prisma.DbNull,
};

export function snapshotManagedPlacementCreative(post: {
  text?: string | null;
  mediaItems?: unknown;
  imageUrls?: string[];
  buttonRows?: unknown;
}) {
  const markup = post.text?.trim() ?? '';
  const html = telegramMarkupToHtml(markup);
  const [plain] = parseTelegramHtml(html);
  const media = normalizeTelegramPostMediaItems(
    post.mediaItems,
    post.imageUrls,
  );
  return snapshot(plain, media[0]?.kind ?? null, [
    html,
    media.map(({ kind, url }) => [kind, url]),
    post.buttonRows ?? [],
  ]);
}

export function snapshotPublishedPlacementCreative(post: {
  id: string;
  text: string | null;
  formattedText: string | null;
  hasMedia: boolean;
  mediaKind: string | null;
  imageUrls: string[];
}) {
  const text = post.text ?? '';
  const mediaKind = post.mediaKind ?? (post.hasMedia ? 'MEDIA' : null);
  const assets = post.imageUrls.length
    ? post.imageUrls
    : mediaKind
      ? [post.id]
      : [];
  return snapshot(text, mediaKind, [
    post.formattedText ?? telegramMarkupToHtml(text),
    assets.map((asset) => [mediaKind, asset]),
    [],
  ]);
}

function snapshot(
  text: string,
  mediaKind: string | null,
  fingerprint: unknown[],
) {
  const preview = Array.from(text.replace(/\s+/gu, ' ').trim().slice(0, 360))
    .slice(0, 180)
    .join('');
  if (!preview && !mediaKind) return clearPlacementCreative;
  return {
    creativeKey: createHash('sha256')
      .update(JSON.stringify(fingerprint))
      .digest('hex'),
    creativeSnapshot: { preview, mediaKind },
  };
}
