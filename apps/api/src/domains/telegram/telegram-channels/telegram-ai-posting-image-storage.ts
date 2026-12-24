import type { AiPostingMode } from '@telegram-system/shared';
import { HttpException } from '@nestjs/common';
import type { PrismaService } from '../../../prisma/prisma.service';
import { telegramAiPostingImageUrlKey } from './telegram-ai-posting-image-identity';
import { addTelegramAiPostingAvatarWatermark } from './telegram-ai-posting-image-reference';
import { normalizeTelegramAiPostingWatermarkLook } from './telegram-ai-posting-glass-emblem';
import {
  letterTelegramAiPostingPostcard,
  type PostcardLettering,
} from './telegram-ai-posting-postcard';
import { decodeAiPostingRunPublications } from './telegram-ai-posting-run-data';
import type { TelegramManagedPostMediaStorageService } from './telegram-managed-post-media-storage.service';

export type StoredImage = {
  url: string;
  sourceId: string;
  previewUrl?: string | null;
  fingerprint?: string;
  visualFingerprint?: string;
  originalUrl?: string;
};

type StoredImageResult =
  | { image: StoredImage; readiness: 'READY' }
  | { image: null; readiness: 'FAILED'; failureCode: string };

type ImageStorageOptions = {
  postcard?: PostcardLettering;
  embeddedGreeting?: boolean;
  watermarkSizePercent?: number;
  watermarkOpacityPercent?: number;
  watermarkGlass?: boolean;
  watermarkLook?: string;
  watermarkX?: number;
  watermarkY?: number;
  aiPosting?: { postingMode: AiPostingMode };
};

const storageFailureCodes: Record<string, string> = {
  'B2 storage configuration is incomplete.':
    'AI_POSTING_IMAGE_STORAGE_CONFIG_MISSING',
  'Failed to authorize immutable object storage.':
    'AI_POSTING_IMAGE_STORAGE_AUTH_FAILED',
  'Failed to resolve immutable object storage bucket.':
    'AI_POSTING_IMAGE_STORAGE_BUCKET_FAILED',
  'Immutable object storage bucket was not found.':
    'AI_POSTING_IMAGE_STORAGE_BUCKET_FAILED',
  'Failed to check immutable object existence.':
    'AI_POSTING_IMAGE_STORAGE_CHECK_FAILED',
  'Failed to prepare immutable object upload.':
    'AI_POSTING_IMAGE_STORAGE_UPLOAD_PREPARE_FAILED',
  'Failed to persist immutable object.':
    'AI_POSTING_IMAGE_STORAGE_UPLOAD_FAILED',
  'Unsupported immutable image content type.':
    'AI_POSTING_IMAGE_STORAGE_CONTENT_TYPE_UNSUPPORTED',
};

function imageStorageFailureCode(error: unknown) {
  const response = error instanceof HttpException ? error.getResponse() : null;
  if (
    response &&
    typeof response === 'object' &&
    'storageCode' in response &&
    typeof response.storageCode === 'string' &&
    /^[a-z_]{1,40}$/.test(response.storageCode)
  )
    return `AI_POSTING_IMAGE_STORAGE_UPLOAD_FAILED_${response.storageCode.toUpperCase()}`;
  const message =
    typeof response === 'string'
      ? response
      : response && typeof response === 'object' && 'message' in response
        ? (response as { message?: unknown }).message
        : null;
  return typeof message === 'string'
    ? (storageFailureCodes[message] ?? 'AI_POSTING_IMAGE_STORAGE_FAILED')
    : 'AI_POSTING_IMAGE_STORAGE_FAILED';
}

export function normalizedPersistedImageUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') &&
      !url.username &&
      !url.password
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

export async function persistTelegramAiPostingImage(
  media: Pick<TelegramManagedPostMediaStorageService, 'persistImageBytes'>,
  input: ImageStorageOptions,
  bytes: Buffer,
  format: string | undefined,
  avatar: Buffer | null,
  identity: Omit<StoredImage, 'url' | 'previewUrl'>,
): Promise<StoredImageResult> {
  if (input.postcard && !input.embeddedGreeting) {
    try {
      bytes = await letterTelegramAiPostingPostcard(bytes, input.postcard);
      format = 'jpeg';
    } catch {
      return {
        image: null,
        readiness: 'FAILED',
        failureCode: 'AI_POSTING_IMAGE_OUTPUT_INVALID',
      };
    }
  }
  try {
    const brandedBytes = avatar
      ? await addTelegramAiPostingAvatarWatermark(
          bytes,
          avatar,
          input.watermarkSizePercent,
          input.watermarkOpacityPercent,
          input.watermarkX,
          input.watermarkY,
          input.watermarkGlass,
          normalizeTelegramAiPostingWatermarkLook(input.watermarkLook),
        )
      : bytes;
    const [url] = await media.persistImageBytes([
      {
        bytes: brandedBytes,
        contentType: avatar
          ? 'image/jpeg'
          : format
            ? `image/${format}`
            : undefined,
      },
    ]);
    const persistedUrl = normalizedPersistedImageUrl(url);
    if (!persistedUrl)
      return {
        image: null,
        readiness: 'FAILED',
        failureCode: 'AI_POSTING_IMAGE_STORAGE_FAILED',
      };
    const previewUrl =
      isReviewedPosting(input.aiPosting?.postingMode) && !avatar
        ? persistedUrl
        : await originalPreview(
            media,
            input.aiPosting?.postingMode,
            avatar,
            bytes,
          );
    return {
      image: {
        url: persistedUrl,
        ...identity,
        ...(previewUrl ? { previewUrl } : {}),
      },
      readiness: 'READY',
    };
  } catch (error) {
    return {
      image: null,
      readiness: 'FAILED',
      failureCode: imageStorageFailureCode(error),
    };
  }
}

/** Drafts a person reviews keep an unwatermarked preview; autopilot posts do not need one. */
const isReviewedPosting = (mode?: AiPostingMode) =>
  mode === 'MANUAL' || mode === 'TEST';

async function originalPreview(
  media: Pick<TelegramManagedPostMediaStorageService, 'persistImageBytes'>,
  mode: AiPostingMode | undefined,
  avatar: Buffer | null,
  bytes: Buffer,
): Promise<string | null> {
  if (!isReviewedPosting(mode) || !avatar) return null;
  try {
    const [url] = await media.persistImageBytes([{ bytes }]);
    return normalizedPersistedImageUrl(url);
  } catch {
    return null;
  }
}

export async function loadUsedTelegramAiPostingImages(
  prisma: PrismaService | undefined,
  workspaceId: string,
  telegramChannelId: string,
) {
  const used = new Set<string>();
  if (!prisma) return used;
  const where = { workspaceId, telegramChannelId };
  const [posts, managed, runs] = await Promise.all([
    prisma.telegramPost.findMany({ where, select: { imageUrls: true } }),
    prisma.telegramManagedPost.findMany({ where, select: { imageUrls: true } }),
    prisma.telegramAiPostingTestRun.findMany({
      where,
      select: { publications: true },
    }),
  ]);
  const add = (value: unknown) => {
    if (typeof value !== 'string' || !value) return;
    used.add(telegramAiPostingImageUrlKey(value));
    const hash = value.match(/\/([a-f0-9]{64})\.[a-z]+(?:[?#]|$)/i)?.[1];
    if (hash) used.add(hash);
  };
  for (const post of [...posts, ...managed]) post.imageUrls.forEach(add);
  for (const run of runs) {
    for (const item of decodeAiPostingRunPublications(run.publications)
      .publications) {
      if (!item || typeof item !== 'object') continue;
      const post = item as Record<string, unknown>;
      for (const key of [
        'imageUrl',
        'imagePreviewUrl',
        'imageFingerprint',
        'imageVisualFingerprint',
        'imageOriginalUrl',
      ])
        add(post[key]);
    }
  }
  return used;
}
