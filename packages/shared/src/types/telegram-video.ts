const videoMimeByExtension: Readonly<Record<string, string>> = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mkv: "video/x-matroska",
  avi: "video/x-msvideo",
  mpg: "video/mpeg",
  mpeg: "video/mpeg",
  "3gp": "video/3gpp",
  "3g2": "video/3gpp2",
  wmv: "video/x-ms-wmv",
  flv: "video/x-flv",
};

/** Telegram may send a video as a generic document, including in stored messages. */
export function telegramVideoMimeType(mime?: string | null, fileName?: string | null) {
  const mediaType = mime?.split(";", 1)[0].trim().toLowerCase();
  if (mediaType && /^video\/[a-z0-9][a-z0-9.+-]*$/.test(mediaType)) return mediaType;
  if (mediaType && mediaType !== "application/octet-stream") return undefined;
  const extension = fileName?.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase();
  return extension && Object.prototype.hasOwnProperty.call(videoMimeByExtension, extension) ? videoMimeByExtension[extension] : undefined;
}
