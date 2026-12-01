import sharp from 'sharp';
import { runBounded } from '../../common/run-bounded';

const INLINE_IMAGE = /^data:image\/(?:jpeg|png|webp);base64,/i;
const MAX_INPUT_LENGTH = 768 * 1024;
const MAX_THUMBNAIL_BYTES = 6 * 1024;

/** Resize distinct inline avatars once per list response. */
export async function promotionAvatarThumbnails(
  photos: ReadonlyArray<string | null | undefined>,
): Promise<ReadonlyMap<string, string | null>> {
  const sources = [
    ...new Set(
      photos.filter((photo): photo is string =>
        Boolean(photo?.startsWith('data:')),
      ),
    ),
  ];
  const thumbnails = await runBounded(sources, 4, async (source) => {
    const prefix = source.match(INLINE_IMAGE)?.[0];
    if (!prefix || source.length > MAX_INPUT_LENGTH)
      return [source, null] as const;
    try {
      const thumbnail = await sharp(
        Buffer.from(source.slice(prefix.length), 'base64'),
        {
          limitInputPixels: 1024 * 1024,
        },
      )
        .rotate()
        .resize(64, 64, { fit: 'cover', withoutEnlargement: true })
        .webp({ quality: 74 })
        .toBuffer();
      return [
        source,
        thumbnail.length <= MAX_THUMBNAIL_BYTES
          ? `data:image/webp;base64,${thumbnail.toString('base64')}`
          : null,
      ] as const;
    } catch {
      return [source, null] as const;
    }
  });
  return new Map(thumbnails);
}

export function promotionAvatarUrl(
  thumbnails: ReadonlyMap<string, string | null>,
  photoUrl?: string | null,
) {
  return photoUrl && thumbnails.has(photoUrl)
    ? (thumbnails.get(photoUrl) ?? null)
    : (photoUrl ?? null);
}
