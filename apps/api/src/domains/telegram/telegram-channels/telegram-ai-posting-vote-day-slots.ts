import {
  emojiVoteRubric,
  isPlainReactionsRubric,
} from './telegram-ai-posting-reaction-rubric';

/** A post that asks readers to vote with reactions (plain-reaction posts carry no call to action). */
export function isEmojiVoteRubric(rubricName: unknown) {
  return (
    !isPlainReactionsRubric(rubricName) &&
    emojiVoteRubric.test(typeof rubricName === 'string' ? rubricName : '')
  );
}

const record = (value: unknown) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

/** Reads the rubric saved with a generated draft (`modelUsage.editorialMetadata.rubric`). */
export function draftIsEmojiVote(modelUsage: unknown) {
  const rubric = record(record(record(modelUsage)?.editorialMetadata)?.rubric);
  return isEmojiVoteRubric(rubric?.name);
}

/**
 * Assigns drafts to slots in queue order. At most one vote draft lands on each
 * local day; a skipped vote stays in stock for a later slot, and a slot with no
 * eligible draft stays vacant for the next run. `votedDays` is shared across
 * every fill of one run and seeded with days that already hold a scheduled vote.
 */
export function assignDraftsToSlots<Slot>(
  drafts: { id: string; vote: boolean }[],
  slots: Slot[],
  dayOf: (slot: Slot) => string,
  votedDays = new Set<string>(),
): { draft: string; slot: Slot }[] {
  const pending = [...drafts];
  const assignments: { draft: string; slot: Slot }[] = [];
  for (const slot of slots) {
    const day = dayOf(slot);
    const index = pending.findIndex(({ vote }) => !vote || !votedDays.has(day));
    if (index < 0) continue;
    const [draft] = pending.splice(index, 1);
    if (draft.vote) votedDays.add(day);
    assignments.push({ draft: draft.id, slot });
  }
  return assignments;
}
