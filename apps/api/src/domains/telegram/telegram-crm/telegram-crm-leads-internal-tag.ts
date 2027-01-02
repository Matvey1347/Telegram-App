import { Prisma } from '@prisma/client';
import { lockCrmTagSettings } from './telegram-crm-system-tags.service';
import { audienceSide } from './telegram-crm-audience-tag';
import { enqueueAudienceBackfill } from './telegram-crm-audience-backfill-enqueue';
import { wakeAudienceBackfillAfterCommit } from './telegram-crm-audience-backfill-wake';

export const INTERNAL_AUDIENCE_TAG = {
  OR: [
    { audienceKey: 'внут' },
    {
      audienceKey: null,
      systemKey: null,
      name: { equals: 'внут', mode: 'insensitive' },
    },
  ],
} satisfies Prisma.TelegramAdvertiserTagWhereInput;

export function isInternalAudienceTag(
  tag:
    | { audienceKey: string | null; systemKey: string | null; name: string }
    | null
    | undefined,
) {
  return audienceSide(tag) === 'внут';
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
  let changed = false;
  if (!tag) {
    const legacy = await tx.telegramAdvertiserTag.findFirst({
      where: {
        workspaceId,
        name: { equals: 'внут', mode: 'insensitive' },
        systemKey: null,
        audienceKey: null,
      },
      select: { id: true },
    });
    if (legacy) {
      tag = await tx.telegramAdvertiserTag.update({
        where: { id: legacy.id }, data: { audienceKey: 'внут' }, select: { id: true },
      });
      changed = true;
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
    changed = true;
  }
  if (changed && await enqueueAudienceBackfill(tx, workspaceId)) wakeAudienceBackfillAfterCommit();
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
  const externalTag = {
    OR: [
      { audienceKey: 'внеш' },
      {
        audienceKey: null,
        systemKey: null,
        name: { equals: 'внеш', mode: 'insensitive' },
      },
    ],
  } satisfies Prisma.TelegramAdvertiserTagWhereInput;
  if (contactIds.length) {
    const external = await tx.telegramAdvertiserTagAssignment.findMany({
      where: {
        workspaceId,
        advertiserId: { in: contactIds },
        tag: externalTag,
      },
      select: { advertiserId: true },
    });
    const protectedIds = new Set(
      external.map(({ advertiserId }) => advertiserId),
    );
    const result = await tx.telegramAdvertiserTagAssignment.createMany({
      data: contactIds
        .filter((id) => !protectedIds.has(id))
        .map((advertiserId) => ({ workspaceId, advertiserId, tagId })),
      skipDuplicates: true,
    });
    created += result.count;
  }
  if (conversationIds.length) {
    const external = await tx.telegramCrmConversationTagAssignment.findMany({
      where: {
        workspaceId,
        conversationId: { in: conversationIds },
        tag: externalTag,
      },
      select: { conversationId: true },
    });
    const protectedIds = new Set(
      external.map(({ conversationId }) => conversationId),
    );
    const result = await tx.telegramCrmConversationTagAssignment.createMany({
      data: conversationIds
        .filter((id) => !protectedIds.has(id))
        .map((conversationId) => ({ workspaceId, conversationId, tagId })),
      skipDuplicates: true,
    });
    created += result.count;
  }
  return created > 0;
}
