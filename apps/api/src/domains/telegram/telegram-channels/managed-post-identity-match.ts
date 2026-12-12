type IdentityMatch = {
  messageIds: string[];
  matchedMessage: { id: string; date: string | null };
};

/** Telegram releases a native schedule within seconds of its stored instant. */
const OWN_SLOT_TOLERANCE_MS = 5 * 60_000;

/**
 * Picks the one publication that identifies a post among content matches.
 * Posts sharing one visible text (a recurring caption) match each other's
 * messages; only the single publication at the post's own slot identifies it.
 * Anything else stays ambiguous and is never guessed.
 */
export function selectPublishedIdentityMatch<T extends IdentityMatch>(
  matches: T[],
  scheduledAt: Date | null,
): T | null {
  const byPublishedMessage = new Map<string, T>();
  for (const match of matches) {
    const current = byPublishedMessage.get(match.matchedMessage.id);
    if (!current || match.messageIds.length < current.messageIds.length) {
      byPublishedMessage.set(match.matchedMessage.id, match);
    }
  }
  const unique = [...byPublishedMessage.values()];
  if (unique.length <= 1) return unique[0] ?? null;
  if (!scheduledAt) return null;
  const slotAt = scheduledAt.getTime();
  const atOwnSlot = unique.filter(
    ({ matchedMessage }) =>
      matchedMessage.date !== null &&
      Math.abs(new Date(matchedMessage.date).getTime() - slotAt) <=
        OWN_SLOT_TOLERANCE_MS,
  );
  return atOwnSlot.length === 1 ? atOwnSlot[0] : null;
}
