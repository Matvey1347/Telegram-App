import type { Prisma } from '@prisma/client';
import { lockCrmTagSettings } from '../telegram-crm-system-tags.service';
import { AUDIENCE_TAG_WHERE } from '../telegram-crm-audience-tag';

export const LEAD_AUDIENCES = ['INTERNAL', 'EXTERNAL'] as const;
export type LeadAudience = (typeof LEAD_AUDIENCES)[number];
const TAG_KEY: Record<LeadAudience, string> = {
  INTERNAL: 'внут',
  EXTERNAL: 'внеш',
};
export const leadAudience = (value: unknown): LeadAudience | null =>
  LEAD_AUDIENCES.find((audience) => audience === value) ?? null;

/**
 * Marks a client made from a found lead. A side chosen earlier stays, and a tag the
 * workspace has deleted is not brought back.
 */
export async function assignLeadAudienceTag(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  advertiserId: string,
  audience: LeadAudience,
) {
  await lockCrmTagSettings(tx, workspaceId);
  const contact = await tx.telegramAdvertiser.findFirst({ where: { workspaceId, id: advertiserId }, select: { audienceSuppressed: true } });
  if (!contact || contact.audienceSuppressed) return;
  const tags = await tx.telegramAdvertiserTag.findMany({
    where: { workspaceId, audienceKey: { in: Object.values(TAG_KEY) } },
    select: { id: true, audienceKey: true },
  });
  const tag = tags.find((row) => row.audienceKey === TAG_KEY[audience]);
  if (!tag) return;
  const marked = await tx.telegramAdvertiserTagAssignment.count({
    where: { workspaceId, advertiserId, tag: AUDIENCE_TAG_WHERE },
  });
  if (!marked)
    await tx.telegramAdvertiserTagAssignment.create({
      data: { workspaceId, advertiserId, tagId: tag.id, audienceSource: 'LEAD_SEARCH' },
    });
}
