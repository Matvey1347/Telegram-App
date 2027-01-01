import { Prisma } from '@prisma/client';

export type AudienceSide = 'внут' | 'внеш';
type TagIdentity = {
  audienceKey: string | null;
  systemKey: string | null;
  name: string;
};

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
