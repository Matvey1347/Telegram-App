import { Prisma } from '@prisma/client';

export type AudienceSide = 'внут' | 'внеш';
type TagIdentity = {
  audienceKey: string | null;
  systemKey: string | null;
  name: string;
};

/** Known preliminary assignments yield to price, legacy, and manual choices. */
export function audiencePriority(row: {
  assignedByUserId: string | null;
  audienceSource?: string | null;
}) {
  if (row.assignedByUserId || row.audienceSource === 'MANUAL') return 3;
  if (row.audienceSource === 'LEAD_SEARCH') return 0;
  if (row.audienceSource === 'PRICE_OFFER') return 1;
  return 2;
}

export function compareAudienceAssignments(
  a: {
    assignedByUserId: string | null;
    audienceSource?: string | null;
    audiencePriceAt?: Date | null;
    audiencePriceMessageId?: string | null;
    audiencePriceEditedAt?: Date | null;
  },
  b: {
    assignedByUserId: string | null;
    audienceSource?: string | null;
    audiencePriceAt?: Date | null;
    audiencePriceMessageId?: string | null;
    audiencePriceEditedAt?: Date | null;
  },
) {
  const priority = audiencePriority(a) - audiencePriority(b);
  if (
    priority ||
    a.audienceSource !== 'PRICE_OFFER' ||
    !a.audiencePriceAt ||
    !b.audiencePriceAt
  )
    return priority;
  return (
    a.audiencePriceAt.getTime() - b.audiencePriceAt.getTime() ||
    (a.audiencePriceMessageId ?? '').localeCompare(
      b.audiencePriceMessageId ?? '',
    ) ||
    (a.audiencePriceEditedAt?.getTime() ?? 0) -
      (b.audiencePriceEditedAt?.getTime() ?? 0)
  );
}

export function audienceSide(
  tag: TagIdentity | null | undefined,
): AudienceSide | null {
  if (!tag) return null;
  if (tag.audienceKey === 'внут' || tag.audienceKey === 'внеш')
    return tag.audienceKey;
  if (tag.audienceKey !== null || tag.systemKey !== null) return null;
  const name = tag.name.toLowerCase();
  return name === 'внут' || name === 'внеш' ? name : null;
}

export const AUDIENCE_TAG_WHERE = {
  OR: [
    { audienceKey: { in: ['внут', 'внеш'] } },
    {
      audienceKey: null,
      systemKey: null,
      OR: [
        { name: { equals: 'внут', mode: 'insensitive' } },
        { name: { equals: 'внеш', mode: 'insensitive' } },
      ],
    },
  ],
} satisfies Prisma.TelegramAdvertiserTagWhereInput;
