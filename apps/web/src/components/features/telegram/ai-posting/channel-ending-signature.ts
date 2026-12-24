export {
  appendChannelEndingSignature,
  channelEndingLink,
  type ChannelEndingSignatureSource,
} from '@telegram-system/shared';

/** What the ending editor saves: "" (automatic base ending) when the draft is the base up to spacing. */
export function storedChannelEnding(draft: string, baseEnding: string) {
  const compact = (value: string) => value.replace(/\s+/gu, "");
  return !draft.trim() || compact(draft) === compact(baseEnding) ? "" : draft;
}
