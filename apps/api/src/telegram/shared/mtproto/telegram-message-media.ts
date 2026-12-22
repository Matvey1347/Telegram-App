/** Link previews are metadata for the text, not attachments. */
export function hasTelegramMessageMedia(
  media: { className?: string } | null | undefined,
) {
  return Boolean(media && media.className !== 'MessageMediaWebPage');
}
