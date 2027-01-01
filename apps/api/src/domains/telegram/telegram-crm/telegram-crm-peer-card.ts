import { NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { findCanonicalAdvertiser } from './telegram-advertiser-identity-resolver';
import { crmContactSelect } from './telegram-crm-contact.mapper';
import { lockCrmTagSettings } from './telegram-crm-system-tags.service';
import { audienceSide } from './telegram-crm-audience-tag';

type CardActor = { ownerMemberId: string | null; userId: string | null };

const latestDate = (...values: Array<Date | null>) => {
  const timestamps = values.flatMap((value) =>
    value ? [value.getTime()] : [],
  );
  return timestamps.length ? new Date(Math.max(...timestamps)) : null;
};

/**
 * The one way a Telegram person gets a CRM card: returns the linked card, or
 * links a free card with the same username, or creates one. Every unlinked chat
 * of the person joins the card with its status and tags. Safe to repeat.
 */
export async function ensureCrmPeerCard(
  tx: Prisma.TransactionClient,
  input: {
    workspaceId: string;
    peerId: string;
    stage: Prisma.TelegramAdvertiserUncheckedCreateInput['stage'];
    /** Used when the Telegram account has no responsible member. */
    fallback: CardActor;
  },
) {
  const { workspaceId, peerId } = input;
  // Same lock order as tag edits and dialog import: tags, chats, person, card.
  await lockCrmTagSettings(tx, workspaceId);
  await tx.$queryRaw`SELECT "id" FROM "TelegramCrmConversation" WHERE "workspaceId" = ${workspaceId} AND "telegramCrmPeerId" = ${peerId} ORDER BY "id" FOR UPDATE`;
  await tx.$queryRaw`SELECT "id" FROM "TelegramCrmPeer" WHERE "workspaceId" = ${workspaceId} AND "id" = ${peerId} FOR UPDATE`;
  const peer = await tx.telegramCrmPeer.findFirst({
    where: { id: peerId, workspaceId },
    select: {
      id: true,
      contactId: true,
      username: true,
      firstName: true,
      lastName: true,
      telegramUserId: true,
      createdAt: true,
      conversations: {
        orderBy: { lastMessageAt: { sort: 'desc', nulls: 'last' } },
        take: 1,
        select: {
          mtprotoAccount: {
            select: { assignedMember: { select: { id: true, userId: true } } },
          },
        },
      },
    },
  });
  if (!peer) throw new NotFoundException('CRM Inbox peer not found');
  const member = peer.conversations[0]?.mtprotoAccount.assignedMember;
  const createdByUserId = input.fallback.userId ?? member?.userId ?? null;
  const existingId =
    peer.contactId ?? (await findFreeCard(tx, workspaceId, peer.username));
  const signals = existingId
    ? null
    : await tx.telegramCrmConversation.aggregate({
        where: { workspaceId, telegramCrmPeerId: peer.id },
        _max: { lastMessageAt: true, lastInboundAt: true, lastOutboundAt: true },
      });
  const contact = existingId
    ? await tx.telegramAdvertiser.findUniqueOrThrow({
        where: { id: existingId },
        select: crmContactSelect,
      })
    : await tx.telegramAdvertiser.create({
        data: {
          workspaceId,
          displayName:
            [peer.firstName, peer.lastName].filter(Boolean).join(' ').trim() ||
            (peer.username
              ? `@${peer.username}`
              : `Telegram ${peer.telegramUserId}`),
          telegramUsername: peer.username,
          stage: input.stage,
          ownerMemberId: member?.id ?? input.fallback.ownerMemberId,
          createdByUserId,
          source: 'TELEGRAM_INBOX',
          isAutoCreated: true,
          // An old chat must not look like a client who came today in reports.
          createdAt: peer.createdAt,
          lastContactAt: latestDate(
            signals!._max.lastMessageAt,
            signals!._max.lastInboundAt,
            signals!._max.lastOutboundAt,
          ),
          lastInboundAt: signals!._max.lastInboundAt,
          lastOutboundAt: signals!._max.lastOutboundAt,
        },
        select: crmContactSelect,
      });
  if (!peer.contactId)
    await tx.telegramCrmPeer.updateMany({
      where: { id: peer.id, workspaceId, contactId: null },
      data: { contactId: contact.id },
    });
  const linked = await tx.telegramCrmConversation.updateMany({
    where: { workspaceId, telegramCrmPeerId: peer.id, contactId: null },
    data: { contactId: contact.id },
  });
  const moved = linked.count
    ? await moveChatOrganization(tx, {
        workspaceId,
        telegramCrmPeerId: peer.id,
        contactId: contact.id,
        transferStatus:
          !existingId ||
          (contact.manualSalesStatus === null &&
            contact.salesStatusChangedAt === null),
      })
    : undefined;
  return { contact: moved ?? contact, linkedConversationCount: linked.count };
}

/** A card already linked to another person is never taken by a reusable username. */
async function findFreeCard(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  username: string | null,
) {
  const identity = {
    workspaceId,
    username: username?.replace(/^@+/, '').toLowerCase() ?? null,
    phone: null,
    email: null,
    // A Telegram display name is not an identity: different peers may share it.
    displayName: null,
    requireNoPeers: true,
  };
  const candidate = await findCanonicalAdvertiser(tx.telegramAdvertiser, identity);
  if (!candidate) return null;
  const locked = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "TelegramAdvertiser" WHERE "id" = ${candidate.id} AND "workspaceId" = ${workspaceId} FOR UPDATE`;
  if (!locked.length) return null;
  const verified = await findCanonicalAdvertiser(tx.telegramAdvertiser, {
    ...identity,
    advertiserId: candidate.id,
  });
  if (!verified) return null;
  const taken = await tx.telegramCrmPeer.count({
    where: { workspaceId, contactId: verified.id },
  });
  return taken ? null : verified.id;
}

async function moveChatOrganization(
  tx: Prisma.TransactionClient,
  { workspaceId, telegramCrmPeerId, contactId, transferStatus }: {
    workspaceId: string;
    telegramCrmPeerId: string;
    contactId: string;
    transferStatus: boolean;
  },
) {
  const conversations = { workspaceId, telegramCrmPeerId, contactId };
  const withDecision = {
    ...conversations,
    OR: [{ manualSalesStatus: { not: null } }, { salesStatusChangedAt: { not: null } }],
  };
  const decision = await tx.telegramCrmConversation.findFirst({
    where: withDecision,
    orderBy: [{ salesStatusChangedAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
    select: { manualSalesStatus: true, salesStatusChangedAt: true },
  });
  const assignments = await tx.telegramCrmConversationTagAssignment.findMany({
    where: { workspaceId, conversation: conversations },
    select: {
      tagId: true,
      createdAt: true,
      assignedByUserId: true,
      tag: { select: { name: true, audienceKey: true, systemKey: true } },
    },
    orderBy: { createdAt: 'desc' },
  });
  if (assignments.length) {
    const existing = await tx.telegramAdvertiserTagAssignment.findMany({
      where: { workspaceId, advertiserId: contactId },
      select: {
        tagId: true,
        assignedByUserId: true,
        tag: { select: { name: true, audienceKey: true, systemKey: true } },
      },
    });
    const manualExisting = existing.find(
      (row) => row.assignedByUserId && audienceSide(row.tag),
    );
    const manualDialog = assignments.find(
      (row) => row.assignedByUserId && audienceSide(row.tag),
    );
    let selectedSide =
      audienceSide(manualExisting?.tag) ??
      audienceSide(manualDialog?.tag) ??
      existing.map(({ tag }) => audienceSide(tag)).find(Boolean) ??
      null;
    if (!manualExisting && manualDialog) {
      const stale = existing
        .filter(({ tag }) => audienceSide(tag) && audienceSide(tag) !== selectedSide)
        .map(({ tagId }) => tagId);
      if (stale.length)
        await tx.telegramAdvertiserTagAssignment.deleteMany({
          where: { workspaceId, advertiserId: contactId, tagId: { in: stale } },
        });
    }
    // Before automated price classification exists, an external dialog tag is a manual choice.
    if (
      !manualExisting && !manualDialog &&
      selectedSide === 'внут' &&
      assignments.some(({ tag }) => audienceSide(tag) === 'внеш')
    ) {
      selectedSide = 'внеш';
      const stale = existing
        .filter(({ tag }) => audienceSide(tag) === 'внут')
        .map(({ tagId }) => tagId);
      if (stale.length)
        await tx.telegramAdvertiserTagAssignment.deleteMany({
          where: { workspaceId, advertiserId: contactId, tagId: { in: stale } },
        });
    }
    const transferable = assignments.filter(({ tag }) => {
      const currentSide = audienceSide(tag);
      if (!currentSide) return true;
      if (selectedSide && selectedSide !== currentSide) return false;
      selectedSide = currentSide;
      return true;
    });
    await tx.telegramAdvertiserTagAssignment.createMany({
      data: transferable.map(({ tagId, assignedByUserId }) => ({
        workspaceId,
        advertiserId: contactId,
        tagId,
        assignedByUserId,
      })),
      skipDuplicates: true,
    });
    for (const assignment of transferable) {
      if (!assignment.assignedByUserId) continue;
      await tx.telegramAdvertiserTagAssignment.updateMany({
        where: { workspaceId, advertiserId: contactId, tagId: assignment.tagId, assignedByUserId: null },
        data: { assignedByUserId: assignment.assignedByUserId },
      });
    }
    await tx.telegramCrmConversationTagAssignment.deleteMany({
      where: { workspaceId, conversation: conversations },
    });
  }
  if (!decision) return;
  await tx.telegramCrmConversation.updateMany({
    where: withDecision,
    data: { manualSalesStatus: null, salesStatusChangedAt: null },
  });
  if (transferStatus) {
    return tx.telegramAdvertiser.update({
      where: { id: contactId, workspaceId },
      data: decision,
      select: crmContactSelect,
    });
  }
}
