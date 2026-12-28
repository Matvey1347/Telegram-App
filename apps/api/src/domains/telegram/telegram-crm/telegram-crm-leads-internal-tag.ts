import { Prisma } from '@prisma/client';
import { lockCrmTagSettings } from './telegram-crm-system-tags.service';

export const INTERNAL_AUDIENCE_TAG = {
  OR: [
    { audienceKey: 'внут' },
    { audienceKey: null, systemKey: null, name: 'внут' },
  ],
} satisfies Prisma.TelegramAdvertiserTagWhereInput;

export function isInternalAudienceTag(
  tag:
    | { audienceKey: string | null; systemKey: string | null; name: string }
    | null
    | undefined,
) {
  return Boolean(
    tag &&
    (tag.audienceKey === 'внут' ||
      (tag.audienceKey === null &&
        tag.systemKey === null &&
        tag.name === 'внут')),
  );
}

type Target = { contactId: string } | { conversationId: string };

/** Call in the status transaction, after locking tag settings and before committing. */
export async function assignLeadsInternalTag(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  target: Target,
) {
  await lockCrmTagSettings(tx, workspaceId);
  let tag = await tx.telegramAdvertiserTag.findFirst({
    where: { workspaceId, audienceKey: 'внут' },
    select: { id: true },
  });
  if (!tag) {
    const legacy = await tx.telegramAdvertiserTag.findFirst({
      where: { workspaceId, name: 'внут', systemKey: null, audienceKey: null },
      select: { id: true },
    });
    if (legacy) {
      tag = await tx.telegramAdvertiserTag.update({
        where: { id: legacy.id }, data: { audienceKey: 'внут' }, select: { id: true },
      });
    }
  }
  if (!tag) {
    let name = 'внут';
    for (let suffix = 0; ; suffix++) {
      const taken = await tx.telegramAdvertiserTag.findFirst({
        where: { workspaceId, name, systemKey: null }, select: { id: true },
      });
      if (!taken) break;
      name = suffix === 0 ? 'Внутренний' : `Внутренний ${suffix + 1}`;
    }
    await tx.telegramAdvertiserTag.createMany({
      data: [{ workspaceId, name, audienceKey: 'внут', color: '#a78bfa', position: 41 }],
      skipDuplicates: true,
    });
    tag = await tx.telegramAdvertiserTag.findFirstOrThrow({
      where: { workspaceId, audienceKey: 'внут' }, select: { id: true },
    });
  }
  if ('contactId' in target) {
    const existing = await tx.telegramAdvertiserTagAssignment.findUnique({
      where: {
        advertiserId_tagId: { advertiserId: target.contactId, tagId: tag.id },
      },
      select: { tagId: true },
    });
    if (existing) return false;
    const result = await tx.telegramAdvertiserTagAssignment.createMany({
      data: [{ workspaceId, advertiserId: target.contactId, tagId: tag.id }],
      skipDuplicates: true,
    });
    return result.count > 0;
  } else {
    const existing = await tx.telegramCrmConversationTagAssignment.findUnique({
      where: {
        conversationId_tagId: {
          conversationId: target.conversationId,
          tagId: tag.id,
        },
      },
      select: { tagId: true },
    });
    if (existing) return false;
    const result = await tx.telegramCrmConversationTagAssignment.createMany({
      data: [
        { workspaceId, conversationId: target.conversationId, tagId: tag.id },
      ],
      skipDuplicates: true,
    });
    return result.count > 0;
  }
}
