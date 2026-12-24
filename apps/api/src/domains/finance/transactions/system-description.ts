type Described = {
  description: string | null;
  date: Date;
  createdAt: Date;
  mutualPromotionParticipantId: string | null;
  investment: { notes: string | null } | null;
  memberCompensationSettlement: { notes: string | null } | null;
};

/** An account's opening investment is dated by its own creation; a member's form sends a day without a time. */
const DATED_BY_CREATION_MS = 60_000;

/**
 * Whether the server wrote the description. The text alone does not tell: a member may type the same words.
 * Generated texts appear only where the linked record has no note, while a manual contribution copies its text there.
 */
export function isSystemDescription(row: Described): boolean {
  const text = row.description ?? '';
  if (row.mutualPromotionParticipantId)
    return text.startsWith('Mutual promotion: ');
  if (row.memberCompensationSettlement)
    return (
      !row.memberCompensationSettlement.notes &&
      text.startsWith('Sales commission paid to ')
    );
  if (!row.investment) return false;
  if (!row.investment.notes)
    return /^(Investment from|Reinvestment withdrawn by) /.test(text);
  return (
    text === 'Opening investment' &&
    row.investment.notes === text &&
    Math.abs(row.date.getTime() - row.createdAt.getTime()) <
      DATED_BY_CREATION_MS
  );
}
