/**
 * Fold CLDR search terms and user input alike, preserving vowel signs.
 * @param {string} text
 */
export function normalizeEmojiSuggestion(text) {
  return text.toLowerCase().normalize("NFKD")
    .replace(/\p{M}/gu, (mark) => /\p{Diacritic}/u.test(mark) ? "" : mark)
    .replace(/[\u2019\u02BC\u2018`]/g, "'")
    .normalize("NFC").trim().replace(/\s+/gu, " ");
}
