// Caption and lettering rules of the "Улюблені листівки" channel (task 191):
// the card carries a short greeting headline in decorative lettering, the
// caption is one bold greeting sentence that ends with a single emoji.

const pictograph =
  /(?:\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3|\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)/gu;

/** The opening exclamation ("Доброго зимового ранку!") when it is a real greeting of 2–6 words. */
export function postcardHeadline(wish: string) {
  const first = wish.match(/^[^!.?]+!/u)?.[0].trim();
  const words = first?.split(/\s+/u).length ?? 0;
  return first && first.length <= 40 && words >= 2 && words <= 6 ? first : wish;
}

/**
 * `**Greeting sentence emoji**` from the first line only (later lines would be a copied signature);
 * emojis anywhere else are removed and the last one (or the topic emoji) closes the sentence.
 */
export function lovedPostcardCaption(text: string, topicEmoji?: string) {
  const caption = text.split(/\n/u).find((line) => line.trim()) ?? '';
  const emojis = caption.match(pictograph) ?? [];
  const body = caption
    .replace(pictograph, '')
    .replace(/\*\*|__/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  const emoji = emojis.at(-1) ?? topicEmoji?.match(pictograph)?.[0] ?? '🤍';
  return `**${body} ${emoji}**`;
}
