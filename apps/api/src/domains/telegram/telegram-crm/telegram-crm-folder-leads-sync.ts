import { Prisma } from '@prisma/client';
import { planLeadsFolderStatus } from './telegram-crm-folder-leads-policy';

type Membership = { conversationId: string; folderId: string };

/** Called under the folder reconciliation lock, in the same transaction. */
export async function syncLeadsFolderStatus(
  tx: Prisma.TransactionClient,
  scope: { workspaceId: string; mtprotoAccountId: string },
  conversationIds: string[],
  leadsFolderIds: string[],
  desired: Membership[],
) {
  if (!conversationIds.length) return;
  const leadIds = new Set(leadsFolderIds);
  const members = new Set(
    desired
      .filter((row) => leadIds.has(row.folderId))
      .map((row) => row.conversationId),
  );
  const candidates = await tx.telegramCrmConversation.findMany({
    where: {
      ...scope,
      id: { in: conversationIds },
      OR: [
        {
          id: { in: [...members] },
          OR: [{ leadsFolderProcessed: null }, { leadsFolderProcessed: false }],
        },
        { id: { notIn: [...members] }, leadsFolderProcessed: true },
      ],
    },
    select: { id: true, contactId: true },
  });
  const candidateIds = candidates.map((row) => row.id);
  if (!candidateIds.length) return;
  const originalContacts = new Map(
    candidates.map((row) => [row.id, row.contactId]),
  );
  const contactIds = [
    ...new Set(
      candidates.flatMap((row) => (row.contactId ? [row.contactId] : [])),
    ),
  ];
  // Match the manual status flow: contact, peers, then conversations.
  if (contactIds.length) {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "TelegramAdvertiser"
      WHERE "workspaceId" = ${scope.workspaceId} AND id IN (${Prisma.join(contactIds)}) ORDER BY id FOR UPDATE`);
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "TelegramCrmPeer"
      WHERE "workspaceId" = ${scope.workspaceId} AND "contactId" IN (${Prisma.join(contactIds)}) ORDER BY id FOR UPDATE`);
  }
  await tx.$queryRaw(Prisma.sql`SELECT id FROM "TelegramCrmConversation"
    WHERE "workspaceId" = ${scope.workspaceId} AND "mtprotoAccountId" = ${scope.mtprotoAccountId}
      AND id IN (${Prisma.join(candidateIds)}) ORDER BY id FOR UPDATE`);
  const select = {
    id: true,
    contactId: true,
    manualSalesStatus: true,
    salesStatusChangedAt: true,
    leadsFolderProcessed: true,
    contact: {
      select: { manualSalesStatus: true, salesStatusChangedAt: true },
    },
  } satisfies Prisma.TelegramCrmConversationSelect;
  const rows = await tx.telegramCrmConversation.findMany({
    where: { ...scope, id: { in: candidateIds } },
    select,
  });
  if (
    rows.length !== candidates.length ||
    rows.some((row) => row.contactId !== originalContacts.get(row.id))
  )
    throw new Error('CRM_FOLDER_CONTACT_CHANGED');
  // Include both direct peer links and conversation links when detecting old merges.
  const peers = contactIds.length
    ? await tx.telegramCrmPeer.findMany({
        where: {
          workspaceId: scope.workspaceId,
          OR: [
            { contactId: { in: contactIds } },
            { conversations: { some: { contactId: { in: contactIds } } } },
          ],
        },
        select: {
          id: true,
          contactId: true,
          conversations: {
            where: { contactId: { in: contactIds } },
            select: { contactId: true },
          },
        },
      })
    : [];
  const peersByContact = new Map<string, Set<string>>();
  for (const peer of peers) {
    const linked = new Set([
      peer.contactId,
      ...peer.conversations.map((row) => row.contactId),
    ]);
    for (const contactId of linked)
      if (contactId && contactIds.includes(contactId)) {
        const ids = peersByContact.get(contactId) ?? new Set<string>();
        ids.add(peer.id);
        peersByContact.set(contactId, ids);
      }
  }
  const mark: string[] = [],
    reset: string[] = [],
    conversations: string[] = [],
    contacts: string[] = [];
  for (const row of rows) {
    const contact = row.contact;
    const plan = planLeadsFolderStatus({
      inFolder: members.has(row.id),
      processed: row.leadsFolderProcessed,
      status: contact ? contact.manualSalesStatus : row.manualSalesStatus,
      changedAt: contact
        ? contact.salesStatusChangedAt
        : row.salesStatusChangedAt,
      merged:
        !!row.contactId && (peersByContact.get(row.contactId)?.size ?? 0) > 1,
    });
    if (plan.processed !== row.leadsFolderProcessed)
      (plan.processed ? mark : reset).push(row.id);
    if (plan.assign)
      (row.contactId ? contacts : conversations).push(row.contactId ?? row.id);
  }
  const timestamp = new Date();
  if (contacts.length)
    await tx.telegramAdvertiser.updateMany({
      where: {
        workspaceId: scope.workspaceId,
        id: { in: contacts },
        manualSalesStatus: null,
      },
      data: { manualSalesStatus: 'LEADS', salesStatusChangedAt: timestamp },
    });
  if (conversations.length)
    await tx.telegramCrmConversation.updateMany({
      where: {
        ...scope,
        id: { in: conversations },
        contactId: null,
        manualSalesStatus: null,
      },
      data: { manualSalesStatus: 'LEADS', salesStatusChangedAt: timestamp },
    });
  if (mark.length)
    await tx.telegramCrmConversation.updateMany({
      where: { ...scope, id: { in: mark } },
      data: { leadsFolderProcessed: true },
    });
  if (reset.length)
    await tx.telegramCrmConversation.updateMany({
      where: { ...scope, id: { in: reset } },
      data: { leadsFolderProcessed: false },
    });
}
