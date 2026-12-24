// Plan 5.5: a confirmed Bot API 429 normally waits for retry_after. An
// advertising or mutual-promotion post may instead go once to a ready reserve
// bot, only when the limit is known to belong to the token (not the channel or
// Telegram as a whole) and the channel still has its one-message-per-second slot.

/** Delay beyond which waiting out the paused token costs an ad/VP its deadline. */
export const RATE_LIMIT_RESERVE_MIN_DELAY_MS = 10_000;
/** A 429 of the same token in another channel this recent shows a token limit. */
export const RATE_LIMIT_TOKEN_EVIDENCE_MS = 60_000;
/** Telegram's per-chat pace: one message per second. */
export const CHANNEL_SEND_SLOT_MS = 1_000;

export function shouldSwitchAfterRateLimit(input: {
  priority: boolean;
  delayMs: number;
  tokenScoped: boolean;
  channelSlotFree: boolean;
  alreadySwitched: boolean;
}) {
  return (
    input.priority &&
    !input.alreadySwitched &&
    input.tokenScoped &&
    input.channelSlotFree &&
    input.delayMs >= RATE_LIMIT_RESERVE_MIN_DELAY_MS
  );
}
