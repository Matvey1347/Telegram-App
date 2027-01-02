const segmenter = typeof Intl !== "undefined" && "Segmenter" in Intl
  ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
  : null;

/** Characters as a reader sees them: a flag, a joined emoji or one with a variation selector stays whole. */
export function splitGraphemes(value: string) {
  if (!value) return [];
  if (!segmenter) return Array.from(value);
  return Array.from(segmenter.segment(value), (part) => part.segment);
}
