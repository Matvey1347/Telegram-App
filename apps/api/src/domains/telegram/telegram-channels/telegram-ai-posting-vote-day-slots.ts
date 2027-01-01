import type { TelegramAiPostingDateWindow } from './telegram-ai-posting-date-window';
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

type QueuedDraft = { id: string; vote: boolean; lengthId?: string; window?: TelegramAiPostingDateWindow };

/**
 * Takes the draft for one slot out of `pending`, in queue order. At most one vote
 * draft lands on each local day; a skipped vote stays in stock for a later slot,
 * and a slot with no eligible draft stays vacant for the next run. `votedDays` is
 * shared across every fill of one run and seeded with days that already hold a
 * scheduled vote.
 */
export function takeDraftForSlot<Slot>(
  pending: QueuedDraft[],
  slot: Slot,
  dayOf: (slot: Slot) => string,
  votedDays: Set<string>,
  /** The lengths a slot asks for. A preference: it never changes which slots get a post. */
  wantedLengths: (slot: Slot) => string[] | undefined = () => undefined,
  /** A rule, unlike the lengths: a draft outside its dates never takes the slot. */
  inWindow: (item: QueuedDraft, slot: Slot) => boolean = () => true,
): string | undefined {
  const day = dayOf(slot);
  const index = pending.findIndex((item) => (!item.vote || !votedDays.has(day)) && inWindow(item, slot));
  if (index < 0) return undefined;
  let draft = pending[index];
  const wanted = wantedLengths(slot);
  const fits = (item: QueuedDraft) => wanted?.includes(item.lengthId ?? '') === true;
  if (wanted?.length && !fits(draft)) {
    // Only a draft of the same kind (vote or not) may step in, and the displaced one takes its
    // place in the queue, so the daily vote cap meets exactly the same sequence as without lengths.
    const other = pending.findIndex((item, at) => at > index && item.vote === draft.vote && fits(item) && inWindow(item, slot));
    if (other >= 0) [draft, pending[other]] = [pending[other], draft];
  }
  pending.splice(index, 1);
  if (draft.vote) votedDays.add(day);
  return draft.id;
}

/** Assigns drafts to all the slots at once, without touching the given queue. */
export function assignDraftsToSlots<Slot>(
  drafts: QueuedDraft[],
  slots: Slot[],
  dayOf: (slot: Slot) => string,
  votedDays = new Set<string>(),
  wantedLengths?: (slot: Slot) => string[] | undefined,
): { draft: string; slot: Slot }[] {
  const pending = [...drafts];
  const assignments: { draft: string; slot: Slot }[] = [];
  for (const slot of slots) {
    const draft = takeDraftForSlot(pending, slot, dayOf, votedDays, wantedLengths);
    if (draft) assignments.push({ draft, slot });
  }
  return assignments;
}
