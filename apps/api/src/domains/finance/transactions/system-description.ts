type Described = {
  description: string | null;
  date: Date;
  createdAt: Date;
  member: { user: { name: string } } | null;
  mutualPromotionParticipant: {
    folderId: string;
    folder: { title: string } | null;
  } | null;
  investment: { notes: string | null; descriptionGenerated?: boolean } | null;
  memberCompensationSettlement: { notes: string | null } | null;
};

export const GENERATED_INVESTMENT_TEXT = /^(Investment from|Reinvestment withdrawn by) .+$/;

/** An account's opening investment is dated by its own creation; a member's form sends a day without a time. */
const DATED_BY_CREATION_MS = 60_000;

/**
 * Whether the server wrote the description. A member may type or edit in similar words, so the whole text
 * must equal what the server writes for the linked record. After a rename it no longer does and stays as stored.
 */
export function isSystemDescription(row: Described): boolean {
  const text = row.description;
  if (!text) return false;
  const promotion = row.mutualPromotionParticipant;
  if (promotion)
    return (
      text ===
      `Mutual promotion: ${promotion.folder?.title ?? promotion.folderId}`
    );
  const member = row.member?.user.name;
  const settlement = row.memberCompensationSettlement;
  if (settlement)
    return !settlement.notes && text === `Sales commission paid to ${member}`;
  if (!row.investment) return false;
  // A generated text leaves the note empty, while a manual contribution copies its text there.
  if (!row.investment.notes) {
    // A row the server wrote with the flag is recognized whatever the member is called now.
    if (row.investment.descriptionGenerated)
      return GENERATED_INVESTMENT_TEXT.test(text);
    return (
      text === `Investment from ${member}` ||
      text === `Reinvestment withdrawn by ${member}`
    );
  }
  return (
    text === 'Opening investment' &&
    row.investment.notes === text &&
    Math.abs(row.date.getTime() - row.createdAt.getTime()) <
      DATED_BY_CREATION_MS
  );
}
