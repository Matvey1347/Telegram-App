import { Prisma } from '@prisma/client';
import { lockCrmTagSettings } from './telegram-crm-system-tags.service';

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
  tag ??= await tx.telegramAdvertiserTag.findFirst({
    where: { workspaceId, name: 'внут', systemKey: null },
    select: { id: true },
  });
  if (!tag) {
    await tx.telegramAdvertiserTag.createMany({
      data: [{ workspaceId, name: 'внут', audienceKey: 'внут', color: '#a78bfa', position: 41 }],
      skipDuplicates: true,
    });
    tag = await tx.telegramAdvertiserTag.findFirstOrThrow({
      where: { workspaceId, audienceKey: 'внут' }, select: { id: true },
    });
  }
  if ('contactId' in target) {
    await tx.telegramAdvertiserTagAssignment.createMany({
      data: [{ workspaceId, advertiserId: target.contactId, tagId: tag.id }], skipDuplicates: true,
    });
  } else {
    await tx.telegramCrmConversationTagAssignment.createMany({
      data: [{ workspaceId, conversationId: target.conversationId, tagId: tag.id }], skipDuplicates: true,
    });
  }
}
