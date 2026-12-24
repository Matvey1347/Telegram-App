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

type Queued = { id: string; vote: boolean; lengthId?: string };

/**
 * Assigns drafts to slots in queue order. At most one vote draft lands on each
 * local day; a skipped vote stays in stock for a later slot, and a slot with no
 * eligible draft stays vacant for the next run. `votedDays` is shared across
 * every fill of one run and seeded with days that already hold a scheduled vote.
 */
export function assignDraftsToSlots<Slot>(
  drafts: Queued[],
  slots: Slot[],
  dayOf: (slot: Slot) => string,
  votedDays = new Set<string>(),
  /** The lengths a slot asks for. A preference: it never costs a slot its post. */
  wantedLengths?: (slot: Slot) => string[] | undefined,
): { draft: string; slot: Slot }[] {
  const plainDays = new Set(votedDays);
  const plain = fillSlots(drafts, slots, dayOf, plainDays);
  let chosen = { assignments: plain, days: plainDays };
  if (wantedLengths) {
    const days = new Set(votedDays);
    const assignments = fillSlots(drafts, slots, dayOf, days, wantedLengths);
    // Taking a later draft early can leave only votes for a day that already has one.
    if (assignments.length >= plain.length) chosen = { assignments, days };
  }
  for (const day of chosen.days) votedDays.add(day);
  return chosen.assignments;
}

function fillSlots<Slot>(
  drafts: Queued[],
  slots: Slot[],
  dayOf: (slot: Slot) => string,
  votedDays: Set<string>,
  wantedLengths: (slot: Slot) => string[] | undefined = () => undefined,
): { draft: string; slot: Slot }[] {
  const pending = [...drafts];
  const assignments: { draft: string; slot: Slot }[] = [];
  for (const slot of slots) {
    const day = dayOf(slot);
    const allowed = ({ vote }: { vote: boolean }) => !vote || !votedDays.has(day);
    const wanted = wantedLengths(slot);
    let index = wanted?.length
      ? pending.findIndex((draft) => allowed(draft) && wanted.includes(draft.lengthId ?? ''))
      : -1;
    if (index < 0) index = pending.findIndex(allowed);
    if (index < 0) continue;
    const [draft] = pending.splice(index, 1);
    if (draft.vote) votedDays.add(day);
    assignments.push({ draft: draft.id, slot });
  }
  return assignments;
}
