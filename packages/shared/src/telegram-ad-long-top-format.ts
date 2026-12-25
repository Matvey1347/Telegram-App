/**
 * Channels offer one hour on top. 2/48 is only ever an explicit choice in a
 * sale: the channel's own 1/48, at its price, with a second hour on top.
 */
export const LONG_TOP_AD_FORMAT = {
  name: "2/48",
  baseName: "1/48",
  topDurationMinutes: 120,
} as const;
