/** A flag, a keycap, or a pictograph with its modifiers and joined parts; then the marks that are left alone. */
const EMOJI = /\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)*|[\uFE0F\u200D\u{E0020}-\u{E007F}]/gu;
/** A divider that stood between an emoji and the words. */
const EDGE = /^[\s|·•–—:,/-]+|[\s|·•–—:,/-]+$/gu;

const tidy = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * The name of a channel as the v2 design shows it: without emoji, with single spaces.
 * Only for the screen: the stored title, the search and the classic design keep the full one.
 * A title made of emoji alone is shown as it is, so a name is never empty.
 */
export function channelName(title: string | null | undefined) {
  const full = tidy(title ?? "");
  return tidy(full.replace(EMOJI, " ")).replace(EDGE, "") || full;
}
