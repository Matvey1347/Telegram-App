/**
 * Recovering the views of a VP placement whose managed post has no Telegram
 * message id yet. Shared by the promotion list and the calendar so both show
 * the same sum. Only slots no linked post accounts for are searched, so an
 * unrelated post with the same text near a delivered slot is never counted.
 */
export type RecoverySlot = {
  publicationId: string;
  telegramChannelId: string;
  instant: number;
  text: string;
};

export type RecoveryLink = {
  publicationId?: string | null;
  telegramChannelId: string;
  /** Millisecond instant the linked post was scheduled for, when known. */
  at: number | null;
};

const WINDOW_MS = 2 * 3_600_000;

/** Slots left after every link that already has Telegram messages took its own slot. */
export function unlinkedSlots<S extends RecoverySlot>(
  slots: S[],
  linksWithMessages: RecoveryLink[],
): S[] {
  const remaining = [...slots];
  for (const link of linksWithMessages) {
    const options = remaining.filter(
      (slot) =>
        slot.telegramChannelId === link.telegramChannelId &&
        (link.publicationId == null ||
          link.publicationId === slot.publicationId),
    );
    if (!options.length) continue;
    const taken =
      link.at == null
        ? options.reduce((best, slot) =>
            slot.instant < best.instant ? slot : best,
          )
        : options.reduce((best, slot) =>
            Math.abs(slot.instant - link.at!) <
            Math.abs(best.instant - link.at!)
              ? slot
              : best,
          );
    remaining.splice(remaining.indexOf(taken), 1);
  }
  return remaining;
}

export function recoveryWhere(slot: RecoverySlot) {
  return {
    telegramChannelId: slot.telegramChannelId,
    text: slot.text,
    postDate: {
      gte: new Date(slot.instant - WINDOW_MS),
      lte: new Date(slot.instant + WINDOW_MS),
    },
  };
}

/** The nearest not yet counted post with the slot's exact text, channel and time window. */
export function matchRecoveredPost<
  T extends {
    telegramChannelId: string;
    telegramMessageId: string;
    text?: string | null;
    postDate: Date;
  },
>(slot: RecoverySlot, posts: T[], counted: Set<string>): T | undefined {
  const { postDate } = recoveryWhere(slot);
  return posts
    .filter(
      (post) =>
        post.telegramChannelId === slot.telegramChannelId &&
        post.text === slot.text &&
        post.postDate >= postDate.gte &&
        post.postDate <= postDate.lte &&
        !counted.has(`${post.telegramChannelId}:${post.telegramMessageId}`) &&
        !counted.has(post.telegramMessageId),
    )
    .sort(
      (left, right) =>
        Math.abs(left.postDate.getTime() - slot.instant) -
        Math.abs(right.postDate.getTime() - slot.instant),
    )[0];
}
