import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import { planLeadsFolderStatus } from './telegram-crm-folder-leads-policy';
import { assignLeadsInternalTags } from './telegram-crm-leads-internal-tag';
import { retryCrmDeadlock } from './telegram-crm-shared-status';
import { lockCrmTagSettings } from './telegram-crm-system-tags.service';

const rowSelect = {
  id: true,
  telegramCrmPeerId: true,
  contactId: true,
  manualSalesStatus: true,
  salesStatusChangedAt: true,
  leadsFolderProcessed: true,
  peer: { select: { contactId: true } },
  contact: { select: { manualSalesStatus: true, salesStatusChangedAt: true } },
} satisfies Prisma.TelegramCrmConversationSelect;
type Conversation = Prisma.TelegramCrmConversationGetPayload<{
  select: typeof rowSelect;
}>;
type Scope = { workspaceId: string; mtprotoAccountId: string };
type Decision = {
  row: Conversation;
  member: boolean;
  processed: boolean;
  assignUnlinked: boolean;
};

async function folderMembership(
  tx: Prisma.TransactionClient,
  scope: Scope,
  ids: string[],
) {
  const folders = (
    await tx.telegramCrmFolder.findMany({
      where: { ...scope, isActive: true },
      select: { id: true, name: true },
    })
  ).filter((folder) => folder.name.trim() === 'Заливы');
  const memberships =
    folders.length && ids.length
      ? await tx.telegramCrmConversationFolder.findMany({
          where: {
            ...scope,
            conversationId: { in: ids },
            folderId: { in: folders.map((folder) => folder.id) },
          },
          select: { conversationId: true },
        })
      : [];
  return {
    hasFolder: folders.length > 0,
    members: new Set(memberships.map((row) => row.conversationId)),
  };
}

async function peerCounts(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  ids: string[],
) {
  if (!ids.length) return new Map<string, Set<string>>();
  const peers = await tx.telegramCrmPeer.findMany({
    where: {
      workspaceId,
      OR: [
        { contactId: { in: ids } },
        { conversations: { some: { contactId: { in: ids } } } },
      ],
    },
    select: {
      id: true,
      contactId: true,
      conversations: {
        where: { contactId: { in: ids } },
        select: { contactId: true },
      },
    },
  });
  const result = new Map<string, Set<string>>();
  for (const peer of peers) {
    for (const contactId of new Set([
      peer.contactId,
      ...peer.conversations.map((row) => row.contactId),
    ])) {
      if (!contactId || !ids.includes(contactId)) continue;
      const peersForContact = result.get(contactId) ?? new Set<string>();
      peersForContact.add(peer.id);
      result.set(contactId, peersForContact);
    }
  }
  return result;
}

function needsReconcile(row: Conversation, member: boolean) {
  const contactUnset =
    row.contact &&
    row.contact.manualSalesStatus === null &&
    row.contact.salesStatusChangedAt === null;
  const conversationDecision =
    row.manualSalesStatus !== null || row.salesStatusChangedAt !== null;
  return (
    (member && row.leadsFolderProcessed !== true) ||
    (!member && row.leadsFolderProcessed === true) ||
    Boolean(
      contactUnset &&
      conversationDecision &&
      (member || row.leadsFolderProcessed !== null),
    )
  );
}

/** Lock tags, conversations, peers, then contacts, matching manual status and live message writes. */
async function planAndUpdateContacts(
  tx: Prisma.TransactionClient,
  scope: Scope,
  ids: string[],
  isCurrent?: () => boolean,
) {
  await acquirePostgresTransactionLock(
    tx,
    `crm-folders:${scope.workspaceId}:${scope.mtprotoAccountId}`,
  );
  if (isCurrent && !isCurrent())
    return { decisions: [] as Decision[], changed: false };
  const { members } = await folderMembership(tx, scope, ids);
  let rows = await tx.telegramCrmConversation.findMany({
    where: { ...scope, id: { in: ids } },
    select: rowSelect,
  });
  rows = rows.filter((row) => needsReconcile(row, members.has(row.id)));
  const initialContacts = [
    ...new Set(
      rows.flatMap((row) =>
        [row.contactId, row.peer.contactId].filter(
          (id): id is string => id !== null,
        ),
      ),
    ),
  ];
  const preflight = await peerCounts(tx, scope.workspaceId, initialContacts);
  rows = rows.filter(
    (row) =>
      !(
        members.has(row.id) &&
        row.leadsFolderProcessed !== true &&
        [row.contactId, row.peer.contactId].some(
          (id) => id !== null && (preflight.get(id)?.size ?? 0) > 1,
        )
      ),
  );
  if (!rows.length) return { decisions: [] as Decision[], changed: false };
  const initialLinks = new Map(
    rows.map((row) => [
      row.id,
      {
        conversation: row.contactId,
        peer: row.peer.contactId,
        peerId: row.telegramCrmPeerId,
      },
    ]),
  );
  const contactIds = [
    ...new Set(
      rows.flatMap((row) =>
        [row.contactId, row.peer.contactId].filter(
          (id): id is string => id !== null,
        ),
      ),
    ),
  ];
  await lockCrmTagSettings(tx, scope.workspaceId);
  await tx.$queryRaw(Prisma.sql`SELECT id FROM "TelegramCrmConversation"
    WHERE "workspaceId" = ${scope.workspaceId} AND id IN (${Prisma.join(rows.map((row) => row.id))}) ORDER BY id FOR UPDATE`);
  const peerIds = [...new Set(rows.map((row) => row.telegramCrmPeerId))];
  await tx.$queryRaw(Prisma.sql`SELECT id FROM "TelegramCrmPeer"
    WHERE "workspaceId" = ${scope.workspaceId} AND id IN (${Prisma.join(peerIds)}) ORDER BY id FOR UPDATE`);
  if (contactIds.length)
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "TelegramAdvertiser"
    WHERE "workspaceId" = ${scope.workspaceId} AND id IN (${Prisma.join(contactIds)}) ORDER BY id FOR UPDATE`);
  rows = await tx.telegramCrmConversation.findMany({
    where: { ...scope, id: { in: rows.map((row) => row.id) } },
    select: rowSelect,
  });
  const peers = await peerCounts(tx, scope.workspaceId, contactIds);
  if (isCurrent && !isCurrent())
    return { decisions: [] as Decision[], changed: false };
  const decisions: Decision[] = [];
  let changed = false;
  // Preserve the newest unlinked manual decision before considering automatic assignment.
  rows.sort(
    (a, b) =>
      (b.salesStatusChangedAt?.getTime() ?? 0) -
      (a.salesStatusChangedAt?.getTime() ?? 0),
  );
  const updatedContacts = new Map<
    string,
    {
      manualSalesStatus: Conversation['manualSalesStatus'];
      salesStatusChangedAt: Date | null;
    }
  >();
  for (const row of rows) {
    const prior = initialLinks.get(row.id);
    if (
      !prior ||
      row.telegramCrmPeerId !== prior.peerId ||
      row.contactId !== prior.conversation ||
      row.peer.contactId !== prior.peer ||
      row.peer.contactId !== row.contactId
    )
      continue;
    if (row.contactId && (peers.get(row.contactId)?.size ?? 0) > 1) continue;
    const member = members.has(row.id);
    let contact = row.contactId
      ? (updatedContacts.get(row.contactId) ?? row.contact)
      : null;
    if (
      row.contactId &&
      contact &&
      contact.manualSalesStatus === null &&
      contact.salesStatusChangedAt === null &&
      (row.manualSalesStatus !== null || row.salesStatusChangedAt !== null) &&
      (member || row.leadsFolderProcessed !== null)
    ) {
      const data = {
        manualSalesStatus: row.manualSalesStatus,
        salesStatusChangedAt: row.salesStatusChangedAt,
      };
      const result = await tx.telegramAdvertiser.updateMany({
        where: {
          workspaceId: scope.workspaceId,
          id: row.contactId,
          manualSalesStatus: null,
          salesStatusChangedAt: null,
        },
        data,
      });
      if (result.count) {
        contact = data;
        updatedContacts.set(row.contactId, data);
        changed = true;
      }
    }
    const plan = planLeadsFolderStatus({
      inFolder: member,
      processed: row.leadsFolderProcessed,
      status: contact ? contact.manualSalesStatus : row.manualSalesStatus,
      changedAt: contact
        ? contact.salesStatusChangedAt
        : row.salesStatusChangedAt,
      merged: false,
    });
    if (plan.assign && row.contactId) {
      const data = {
        manualSalesStatus: 'LEADS' as const,
        salesStatusChangedAt: new Date(),
      };
      const result = await tx.telegramAdvertiser.updateMany({
        where: {
          workspaceId: scope.workspaceId,
          id: row.contactId,
          manualSalesStatus: null,
          ...(row.leadsFolderProcessed === false
            ? {}
            : { salesStatusChangedAt: null }),
        },
        data,
      });
      if (result.count) {
        updatedContacts.set(row.contactId, data);
        changed = true;
      }
    }
    if (plan.processed !== null)
      decisions.push({
        row,
        member,
        processed: plan.processed,
        assignUnlinked: plan.assign && !row.contactId,
      });
  }
  await assignLeadsInternalTags(tx, scope.workspaceId, {
    contactIds: [...updatedContacts]
      .filter(([, contact]) => contact.manualSalesStatus === 'LEADS')
      .map(([contactId]) => contactId),
    conversationIds: [],
  });
  return { decisions, changed };
}

/** Persist markers separately so no transaction holds both contact and conversation locks. */
async function applyConversationDecisions(
  tx: Prisma.TransactionClient,
  scope: Scope,
  decisions: Decision[],
  refreshDefinitions: boolean,
) {
  await acquirePostgresTransactionLock(
    tx,
    `crm-folders:${scope.workspaceId}:${scope.mtprotoAccountId}`,
  );
  const { hasFolder, members } = await folderMembership(
    tx,
    scope,
    decisions.map(({ row }) => row.id),
  );
  const current = decisions.filter(
    ({ row, member }) => members.has(row.id) === member,
  );
  if (current.length) {
    const updated = await tx.$queryRaw<
      Array<{ id: string; assign: boolean }>
    >(Prisma.sql`UPDATE "TelegramCrmConversation" AS conversation
      SET "leadsFolderProcessed" = incoming.processed,
          "manualSalesStatus" = CASE WHEN incoming.assign THEN 'LEADS'::"TelegramCrmManualSalesStatus" ELSE conversation."manualSalesStatus" END,
          "salesStatusChangedAt" = CASE WHEN incoming.assign THEN NOW() ELSE conversation."salesStatusChangedAt" END
      FROM (VALUES ${Prisma.join(current.map(({ row, processed, assignUnlinked }) => Prisma.sql`(${row.id}::text, ${row.contactId}::text, ${row.leadsFolderProcessed}::boolean, ${processed}::boolean, ${assignUnlinked}::boolean, ${row.manualSalesStatus}::text, ${row.salesStatusChangedAt}::timestamp)`))})
        AS incoming(id, contact, previous, processed, assign, status, changed)
      WHERE conversation.id = incoming.id AND conversation."workspaceId" = ${scope.workspaceId} AND conversation."mtprotoAccountId" = ${scope.mtprotoAccountId}
        AND conversation."contactId" IS NOT DISTINCT FROM incoming.contact
        AND conversation."leadsFolderProcessed" IS NOT DISTINCT FROM incoming.previous
        AND EXISTS (SELECT 1 FROM "TelegramCrmPeer" peer WHERE peer.id = conversation."telegramCrmPeerId" AND peer."workspaceId" = conversation."workspaceId" AND peer."contactId" IS NOT DISTINCT FROM incoming.contact)
        AND (NOT incoming.assign OR (conversation."manualSalesStatus"::text IS NOT DISTINCT FROM incoming.status AND conversation."salesStatusChangedAt" IS NOT DISTINCT FROM incoming.changed))
      RETURNING conversation.id, incoming.assign`);
    await assignLeadsInternalTags(tx, scope.workspaceId, {
      contactIds: [],
      conversationIds: updated.filter((row) => row.assign).map((row) => row.id),
    });
  }
  if (!hasFolder && refreshDefinitions) {
    const needsReset = await tx.telegramCrmConversation.findFirst({
      where: { ...scope, leadsFolderProcessed: true },
      select: { id: true },
    });
    if (needsReset)
      await tx.telegramCrmConversation.updateMany({
        where: { ...scope, leadsFolderProcessed: true },
        data: { leadsFolderProcessed: false },
      });
  }
}

export async function reconcileLeadsFolderStatus(
  prisma: PrismaService,
  scope: Scope,
  conversationIds: string[],
  refreshDefinitions: boolean,
  isCurrent?: () => boolean,
) {
  const stale = new Error('CRM folder reconciliation became stale');
  try {
    return await retryCrmDeadlock(() =>
      prisma.$transaction(async (tx) => {
        const planned = await planAndUpdateContacts(
          tx,
          scope,
          conversationIds,
          isCurrent,
        );
        if (isCurrent && !isCurrent()) throw stale;
        if (!planned.decisions.length && !refreshDefinitions)
          return planned.changed;
        await applyConversationDecisions(
          tx,
          scope,
          planned.decisions,
          refreshDefinitions,
        );
        if (isCurrent && !isCurrent()) throw stale;
        return (
          planned.changed ||
          planned.decisions.some((decision) => decision.assignUnlinked)
        );
      }),
    );
  } catch (error) {
    if (error === stale) return false;
    throw error;
  }
}
