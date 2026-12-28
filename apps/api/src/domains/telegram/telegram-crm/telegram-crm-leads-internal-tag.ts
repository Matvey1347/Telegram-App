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

/** Finds, adopts or creates the internal tag. The caller must be in a transaction. */
async function requireInternalTagId(
  tx: Prisma.TransactionClient,
  workspaceId: string,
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
  return tag.id;
}

type Target = { contactId: string } | { conversationId: string };

/** Call in the status transaction; take lockCrmTagSettings before locking contact or conversation rows. */
export async function assignLeadsInternalTag(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  target: Target,
) {
  return assignLeadsInternalTags(
    tx,
    workspaceId,
    'contactId' in target
      ? { contactIds: [target.contactId], conversationIds: [] }
      : { contactIds: [], conversationIds: [target.conversationId] },
  );
}

/** Same as above for many targets, in a fixed number of queries. */
export async function assignLeadsInternalTags(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  targets: { contactIds: string[]; conversationIds: string[] },
) {
  const { contactIds, conversationIds } = targets;
  if (!contactIds.length && !conversationIds.length) return false;
  const tagId = await requireInternalTagId(tx, workspaceId);
  let created = 0;
  if (contactIds.length) {
    const result = await tx.telegramAdvertiserTagAssignment.createMany({
      data: contactIds.map((advertiserId) => ({ workspaceId, advertiserId, tagId })),
      skipDuplicates: true,
    });
    created += result.count;
  }
  if (conversationIds.length) {
    const result = await tx.telegramCrmConversationTagAssignment.createMany({
      data: conversationIds.map((conversationId) => ({ workspaceId, conversationId, tagId })),
      skipDuplicates: true,
    });
    created += result.count;
  }
  return created > 0;
}
