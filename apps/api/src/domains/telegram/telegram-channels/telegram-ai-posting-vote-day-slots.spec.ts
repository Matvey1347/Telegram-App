import {
  assignDraftsToSlots,
  draftIsEmojiVote,
} from './telegram-ai-posting-vote-day-slots';

const dayOf = (slot: { scheduledAt: string }) => slot.scheduledAt.slice(0, 10);

describe('assignDraftsToSlots', () => {
  it('gives the second same-day slot an ordinary post when the stock starts with two votes', () => {
    const slots = [
      { scheduledAt: '2026-01-05T09:00:00Z' },
      { scheduledAt: '2026-01-05T18:00:00Z' },
    ];
    const drafts = [
      { id: 'vote-1', vote: true },
      { id: 'vote-2', vote: true },
      { id: 'plain', vote: false },
    ];

    expect(assignDraftsToSlots(drafts, slots, dayOf)).toEqual([
      { draft: 'vote-1', slot: slots[0] },
      { draft: 'plain', slot: slots[1] },
    ]);
  });

  it('keeps the skipped vote in stock for the next day', () => {
    const slots = [
      { scheduledAt: '2026-01-05T09:00:00Z' },
      { scheduledAt: '2026-01-05T18:00:00Z' },
      { scheduledAt: '2026-01-06T09:00:00Z' },
    ];
    const drafts = [
      { id: 'vote-1', vote: true },
      { id: 'vote-2', vote: true },
      { id: 'plain', vote: false },
    ];

    expect(
      assignDraftsToSlots(drafts, slots, dayOf).map(({ draft }) => draft),
    ).toEqual(['vote-1', 'plain', 'vote-2']);
  });

  it('leaves a slot vacant when only same-day votes remain', () => {
    const slots = [
      { scheduledAt: '2026-01-05T09:00:00Z' },
      { scheduledAt: '2026-01-05T18:00:00Z' },
    ];
    const drafts = [
      { id: 'vote-1', vote: true },
      { id: 'vote-2', vote: true },
    ];

    expect(
      assignDraftsToSlots(drafts, slots, dayOf).map(({ draft }) => draft),
    ).toEqual(['vote-1']);
  });
});

describe('draftIsEmojiVote', () => {
  const usage = (name: string) => ({ editorialMetadata: { rubric: { name } } });

  it('marks a draft whose saved rubric asks readers to vote with reactions', () => {
    expect(draftIsEmojiVote(usage('Обираєте наступну тему'))).toBe(true);
  });

  it('does not mark plain-reaction posts, which carry no call to action', () => {
    expect(draftIsEmojiVote(usage('Вибір за секунду · дві реакції'))).toBe(
      false,
    );
  });

  it('tolerates missing generation metadata', () => {
    expect(draftIsEmojiVote(null)).toBe(false);
    expect(draftIsEmojiVote({})).toBe(false);
  });
});
