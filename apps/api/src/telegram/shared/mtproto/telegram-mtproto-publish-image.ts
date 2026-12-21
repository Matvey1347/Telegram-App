import { execFile as execFileCallback } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { CustomFile } from 'telegram/client/uploads';
import { readLocalStackMedia } from '../../../config/local-object-storage-reader';
import {
  fetchPublicMediaResponse as fetchPublicResponse,
  PublicFetchError,
} from '../core/public-http-fetch';

const execFile = promisify(execFileCallback);
const maxBytes = 10 * 1024 * 1024;
const protectedImageProxy = 'https://images.weserv.nl/';

const imageRequestHeaders = {
  Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
  'User-Agent':
    'Mozilla/5.0 (compatible; TelegramSystemImageFetcher/1.0; +https://telegram.org)',
} as const;

const localContentTypes: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  mp4: 'video/mp4',
  webm: 'video/webm',
};

/**
 * Media the local AI-posting stack stored on its own disk (local database
 * only, never production) is read from there; everything else is downloaded.
 */
const fetchPublicMediaResponse = async (
  url: URL,
  options: Parameters<typeof fetchPublicResponse>[1],
) => {
  const bytes = readLocalStackMedia(url.toString());
  if (!bytes) return fetchPublicResponse(url, options);
  const extension = url.pathname.split('.').pop()?.toLowerCase() ?? '';
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: { 'content-type': localContentTypes[extension] ?? 'image/jpeg' },
  });
};

// Every hop is address-checked and pinned (SSRF guard, security-02); plain
// HTTP stays accepted for legacy post media but never for private addresses.
const fetchImage = (url: URL) =>
  fetchPublicMediaResponse(url, {
    headers: imageRequestHeaders,
    timeoutMs: 20_000,
    limitBytes: maxBytes,
    allowHttp: true,
  });

const blockedError = (error: unknown, label: string, limit: string) => {
  if (!(error instanceof PublicFetchError)) return null;
  if (error.code === 'TOO_LARGE')
    return new Error(`${label} is larger than ${limit}`);
  return error.code === 'HOST_BLOCKED' || error.code === 'URL_INVALID'
    ? new Error(`${label} URL points to a private or non-public address`)
    : null;
};

const protectedImageProxyUrl = (source: URL) => {
  const proxy = new URL(protectedImageProxy);
  proxy.searchParams.set('url', source.toString());
  return proxy;
};

export const convertTelegramPublishImageWithSips = async (
  buffer: Buffer,
  contentType: string,
) => {
  const extensions: Record<string, string> = {
    'image/avif': 'avif',
    'image/heic': 'heic',
    'image/heif': 'heif',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/bmp': 'bmp',
    'image/tiff': 'tiff',
  };
  const tempDir = await mkdtemp(join(tmpdir(), 'telegram-publish-image-'));
  const inputPath = join(tempDir, `input.${extensions[contentType] || 'img'}`);
  const outputPath = join(tempDir, 'output.jpg');
  try {
    await writeFile(inputPath, buffer);
    await execFile('sips', [
      '-s',
      'format',
      'jpeg',
      inputPath,
      '--out',
      outputPath,
    ]);
    return await readFile(outputPath);
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
};

const normalize = async (
  buffer: Buffer,
  contentType: string,
  index: number,
  convertWithSips: (buffer: Buffer, contentType: string) => Promise<Buffer>,
) => {
  if (new Set(['image/jpeg', 'image/png']).has(contentType)) {
    try {
      const { width = 0, height = 0 } = await sharp(buffer).metadata();
      const ratio =
        width > 0 && height > 0
          ? Math.max(width / height, height / width)
          : Number.POSITIVE_INFINITY;
      if (width > 0 && height > 0 && width + height <= 10_000 && ratio <= 20) {
        return { buffer, contentType };
      }
    } catch {
      /* Re-encode corrupt metadata below. */
    }
  }
  try {
    const converted = await sharp(buffer, { animated: true })
      .rotate()
      .resize({
        width: 4096,
        height: 4096,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .jpeg({ quality: 92, mozjpeg: true })
      .toBuffer();
    if (!converted.length) throw new Error('empty_conversion');
    if (converted.length > maxBytes) throw new Error('converted_too_large');
    return { buffer: converted, contentType: 'image/jpeg' as const };
  } catch (error) {
    const converted = await convertWithSips(buffer, contentType).catch(
      () => null,
    );
    if (converted) {
      if (converted.length > maxBytes) {
        throw new Error(
          `Image ${index + 1} could not be converted for Telegram (converted image is larger than 10 MB)`,
        );
      }
      return { buffer: converted, contentType: 'image/jpeg' as const };
    }
    const reason =
      error instanceof Error && error.message === 'converted_too_large'
        ? 'converted image is larger than 10 MB'
        : 'unsupported or corrupted format';
    throw new Error(
      `Image ${index + 1} could not be converted for Telegram (${reason})`,
    );
  }
};

export const downloadTelegramPublishImage = async (
  url: string,
  index: number,
  convertWithSips = convertTelegramPublishImageWithSips,
) => {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new Error(`Image ${index + 1} has an invalid URL`);
  }
  if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
    throw new Error(`Image ${index + 1} must use an HTTP or HTTPS URL`);
  }
  let response: Response;
  try {
    response = await fetchImage(parsedUrl);
    // Some public image CDNs reject server IPs through anti-hotlink or
    // Cloudflare rules. The proxy is only a retrieval fallback; Telegram still
    // receives uploaded bytes, never the proxy URL.
    if (response.status === 401 || response.status === 403) {
      response = await fetchImage(protectedImageProxyUrl(parsedUrl));
    }
  } catch (error) {
    throw (
      blockedError(error, `Image ${index + 1}`, '10 MB') ??
      new Error(`Could not download image ${index + 1} before publishing`)
    );
  }
  if (!response.ok)
    throw new Error(
      `Could not download image ${index + 1} (HTTP ${response.status})`,
    );
  const contentType = (response.headers.get('content-type') || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (!contentType.startsWith('image/'))
    throw new Error(`File ${index + 1} is not a valid image`);
  const declaredSize = Number(response.headers.get('content-length') || 0);
  if (declaredSize > maxBytes)
    throw new Error(`Image ${index + 1} is larger than 10 MB`);
  const buffer = Buffer.from(await response.arrayBuffer());
  if (!buffer.length) throw new Error(`Image ${index + 1} is empty`);
  if (buffer.length > maxBytes)
    throw new Error(`Image ${index + 1} is larger than 10 MB`);
  const normalized = await normalize(
    buffer,
    contentType,
    index,
    convertWithSips,
  );
  const extension = normalized.contentType === 'image/png' ? 'png' : 'jpg';
  return new CustomFile(
    `telegram-post-${index + 1}.${extension}`,
    normalized.buffer.length,
    '',
    normalized.buffer,
  );
};

export const downloadTelegramPublishMotion = async (
  url: string,
  index: number,
  kind: 'VIDEO' | 'ANIMATION',
  fileName?: string | null,
) => {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new Error(`Media ${index + 1} has an invalid URL`);
  }
  if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
    throw new Error(`Media ${index + 1} must use an HTTP or HTTPS URL`);
  }
  const maxMediaBytes = 20 * 1024 * 1024;
  let blocked: Error | null = null;
  const response = await fetchPublicMediaResponse(parsedUrl, {
    timeoutMs: 30_000,
    limitBytes: maxMediaBytes,
    allowHttp: true,
  }).catch((error: unknown) => {
    blocked = blockedError(error, `Media ${index + 1}`, '20 MB');
    return null;
  });
  if (blocked) throw blocked;
  if (!response?.ok) {
    throw new Error(`Could not download media ${index + 1} before publishing`);
  }
  const declaredSize = Number(response.headers.get('content-length') || 0);
  if (declaredSize > maxMediaBytes)
    throw new Error(`Media ${index + 1} is larger than 20 MB`);
  const buffer = Buffer.from(await response.arrayBuffer());
  if (!buffer.length) throw new Error(`Media ${index + 1} is empty`);
  if (buffer.length > maxMediaBytes)
    throw new Error(`Media ${index + 1} is larger than 20 MB`);
  const contentType = (response.headers.get('content-type') || '')
    .split(';', 1)[0]
    .trim()
    .toLowerCase();
  const extension =
    contentType === 'image/gif'
      ? 'gif'
      : contentType === 'video/webm'
        ? 'webm'
        : 'mp4';
  const safeName =
    fileName?.trim().replace(/[^\p{L}\p{N}._-]+/gu, '-') ||
    `telegram-${kind.toLowerCase()}-${index + 1}.${extension}`;
  return new CustomFile(safeName, buffer.length, '', buffer);
};
