import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import { planLeadsFolderStatus } from './telegram-crm-folder-leads-policy';

type Membership = { conversationId: string; folderId: string };

async function peerCounts(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  contactIds: string[],
) {
  if (!contactIds.length) return new Map<string, Set<string>>();
  const peers = await tx.telegramCrmPeer.findMany({
    where: {
      workspaceId,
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
  });
  const result = new Map<string, Set<string>>();
  for (const peer of peers) {
    const linked = new Set([
      peer.contactId,
      ...peer.conversations.map((row) => row.contactId),
    ]);
    for (const contactId of linked)
      if (contactId && contactIds.includes(contactId)) {
        const ids = result.get(contactId) ?? new Set<string>();
        ids.add(peer.id);
        result.set(contactId, ids);
      }
  }
  return result;
}

/** Called under the folder reconciliation lock in a fresh transaction. */
export async function syncLeadsFolderStatus(
  tx: Prisma.TransactionClient,
  scope: { workspaceId: string; mtprotoAccountId: string },
  conversationIds: string[],
  leadsFolderIds: string[],
  desired: Membership[],
) {
  if (!conversationIds.length) return false;
  const leadIds = new Set(leadsFolderIds);
  const members = new Set(
    desired
      .filter((row) => leadIds.has(row.folderId))
      .map((row) => row.conversationId),
  );
  let candidates = await tx.telegramCrmConversation.findMany({
    where: {
      ...scope,
      id: { in: conversationIds },
      OR: [
        {
          id: { in: [...members] },
          OR: [{ leadsFolderProcessed: null }, { leadsFolderProcessed: false }],
        },
        {
          id: { in: [...members] },
          leadsFolderProcessed: true,
          manualSalesStatus: 'LEADS',
          contact: {
            is: { manualSalesStatus: null, salesStatusChangedAt: null },
          },
        },
        {
          id: { in: [...members] },
          leadsFolderProcessed: true,
          contactId: null,
          peer: { is: { contactId: { not: null } } },
        },
        { id: { notIn: [...members] }, leadsFolderProcessed: true },
      ],
    },
    select: {
      id: true,
      contactId: true,
      leadsFolderProcessed: true,
      peer: { select: { contactId: true } },
    },
  });
  const initialContacts = [
    ...new Set(
      candidates.flatMap((row) =>
        [row.contactId, row.peer.contactId].filter(
          (id): id is string => id !== null,
        ),
      ),
    ),
  ];
  const initialPeers = await peerCounts(tx, scope.workspaceId, initialContacts);
  candidates = candidates.filter(
    (row) =>
      !(
        members.has(row.id) &&
        row.leadsFolderProcessed !== true &&
        [row.contactId, row.peer.contactId].some(
          (id) => id !== null && (initialPeers.get(id)?.size ?? 0) > 1,
        )
      ),
  );
  const candidateIds = candidates.map((row) => row.id);
  if (!candidateIds.length) return false;
  const originalContacts = new Map(
    candidates.map((row) => [
      row.id,
      { conversation: row.contactId, peer: row.peer.contactId },
    ]),
  );
  const contactIds = [
    ...new Set(
      candidates.flatMap((row) =>
        [row.contactId, row.peer.contactId].filter(
          (id): id is string => id !== null,
        ),
      ),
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
    peer: { select: { contactId: true } },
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
    rows.some(
      (row) =>
        row.contactId !== originalContacts.get(row.id)?.conversation ||
        row.peer.contactId !== originalContacts.get(row.id)?.peer,
    )
  )
    throw new Error('CRM_FOLDER_CONTACT_CHANGED');
  // Recheck after locking: an identity may have been attached since preflight.
  const peersByContact = await peerCounts(tx, scope.workspaceId, contactIds);
  const mark: string[] = [],
    reset: string[] = [],
    unmark: string[] = [],
    conversations: string[] = [],
    contacts: string[] = [];
  for (const row of rows) {
    const contact = row.contact;
    if (row.peer.contactId !== row.contactId) {
      if (!members.has(row.id) && row.leadsFolderProcessed === true)
        reset.push(row.id);
      else if (
        row.leadsFolderProcessed === true &&
        row.peer.contactId &&
        (peersByContact.get(row.peer.contactId)?.size ?? 0) > 1
      )
        unmark.push(row.id);
      continue;
    }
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
    const merged =
      !!row.contactId && (peersByContact.get(row.contactId)?.size ?? 0) > 1;
    const transfer =
      members.has(row.id) &&
      row.leadsFolderProcessed === true &&
      row.manualSalesStatus === 'LEADS' &&
      contact?.manualSalesStatus === null &&
      contact.salesStatusChangedAt === null;
    if (transfer && merged) {
      unmark.push(row.id);
      continue;
    }
    if (transfer && row.contactId) contacts.push(row.contactId);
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
  if (unmark.length)
    await tx.telegramCrmConversation.updateMany({
      where: { ...scope, id: { in: unmark } },
      data: { leadsFolderProcessed: null },
    });
  return contacts.length > 0 || conversations.length > 0;
}

/** Re-read persisted membership after the importing transaction releases its locks. */
export async function reconcileLeadsFolderStatus(
  prisma: PrismaService,
  scope: { workspaceId: string; mtprotoAccountId: string },
  conversationIds: string[],
  refreshDefinitions: boolean,
  isCurrent?: () => boolean,
) {
  return prisma.$transaction(async (tx) => {
    await acquirePostgresTransactionLock(
      tx,
      `crm-folders:${scope.workspaceId}:${scope.mtprotoAccountId}`,
    );
    if (isCurrent && !isCurrent()) return false;
    const folders = (
      await tx.telegramCrmFolder.findMany({
        where: { ...scope, isActive: true },
        select: { id: true, name: true },
      })
    ).filter((folder) => folder.name.trim() === 'Заливы');
    if (!folders.length) {
      const needsReset =
        refreshDefinitions &&
        (await tx.telegramCrmConversation.findFirst({
          where: { ...scope, leadsFolderProcessed: true },
          select: { id: true },
        }));
      if (needsReset)
        await tx.telegramCrmConversation.updateMany({
          where: { ...scope, leadsFolderProcessed: true },
          data: { leadsFolderProcessed: false },
        });
      return false;
    }
    if (!conversationIds.length) return false;
    const desired = await tx.telegramCrmConversationFolder.findMany({
      where: {
        ...scope,
        conversationId: { in: conversationIds },
        folderId: { in: folders.map((folder) => folder.id) },
      },
      select: { conversationId: true, folderId: true },
    });
    if (isCurrent && !isCurrent()) return false;
    return syncLeadsFolderStatus(
      tx,
      scope,
      conversationIds,
      folders.map((folder) => folder.id),
      desired,
    );
  });
}
