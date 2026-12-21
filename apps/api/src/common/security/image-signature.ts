import { BadRequestException } from '@nestjs/common';

export type DetectedImage = {
  mime: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
  extension: 'png' | 'jpg' | 'webp' | 'gif';
};

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function startsWith(buf: Buffer, bytes: number[], offset = 0): boolean {
  if (buf.length < offset + bytes.length) return false;
  return bytes.every((b, i) => buf[offset + i] === b);
}

/** Detects the image format by byte signature only; the client MIME and name are never trusted. */
export function detectImageBySignature(buf: Buffer): DetectedImage | null {
  if (startsWith(buf, PNG)) return { mime: 'image/png', extension: 'png' };
  if (startsWith(buf, [0xff, 0xd8, 0xff]))
    return { mime: 'image/jpeg', extension: 'jpg' };
  if (
    startsWith(buf, [0x52, 0x49, 0x46, 0x46]) &&
    startsWith(buf, [0x57, 0x45, 0x42, 0x50], 8)
  )
    return { mime: 'image/webp', extension: 'webp' };
  const head = buf.subarray(0, 6).toString('latin1');
  if (head === 'GIF87a' || head === 'GIF89a')
    return { mime: 'image/gif', extension: 'gif' };
  return null;
}

export function assertImageUpload(
  file: { buffer?: Buffer; size?: number } | undefined,
  maxBytes: number,
): DetectedImage {
  const buffer = file?.buffer;
  if (!buffer || buffer.length === 0)
    throw new BadRequestException('Image file is required');
  if (buffer.length > maxBytes)
    throw new BadRequestException('Image file is too large');
  const detected = detectImageBySignature(buffer);
  if (!detected)
    throw new BadRequestException(
      'Unsupported image content: only PNG, JPEG, WebP and GIF are allowed',
    );
  return detected;
}
