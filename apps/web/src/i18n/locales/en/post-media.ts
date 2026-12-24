import type { TranslationCatalog } from "@/i18n/types";

/** Media block of a post; field names are shared with `dealCard.post.media*`. */
const postMedia = {
  "postMedia.kind.PHOTO": "PHOTO",
  "postMedia.kind.VIDEO": "VIDEO",
  "postMedia.kind.ANIMATION": "ANIMATION",
  "postMedia.error.kind": "This post can only use the supported media types.",
  "postMedia.error.animation": "GIF/animation must be the only media item in a post.",
  "postMedia.error.size": "Media files must be {size} MB or smaller.",
  "postMedia.error.onlyPhotos": "Only photos can replace this post's media.",
  "postMedia.error.unsupported": "Only photos, GIFs, MP4 and WebM videos are supported.",
  "postMedia.error.upload": "Media upload failed. Ensure each file is no larger than {size} MB.",
  "postMedia.error.unknownUrl": "Could not detect the media type. Use a direct image, video or GIF file URL.",
  "postMedia.error.invalidUrl": "Enter a valid HTTP or HTTPS media URL.",
} as const satisfies TranslationCatalog;

export default postMedia;
