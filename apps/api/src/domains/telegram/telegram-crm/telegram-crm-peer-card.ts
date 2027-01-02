import { NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { findCanonicalAdvertiser } from './telegram-advertiser-identity-resolver';
import { crmContactSelect } from './telegram-crm-contact.mapper';
import { lockCrmTagSettings } from './telegram-crm-system-tags.service';
import { audiencePriority, audienceSide, compareAudienceAssignments } from './telegram-crm-audience-tag';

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
        select: { ...crmContactSelect, audienceSuppressed: true },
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
        select: { ...crmContactSelect, audienceSuppressed: true },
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
        targetSuppressed: contact.audienceSuppressed,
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
  { workspaceId, telegramCrmPeerId, contactId, transferStatus, targetSuppressed }: {
    workspaceId: string;
    telegramCrmPeerId: string;
    contactId: string;
    transferStatus: boolean;
    targetSuppressed: boolean;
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
      audienceSource: true,
      audiencePriceAt: true,
      audiencePriceMessageId: true, audiencePriceEditedAt: true,
      audiencePriceTextHash: true,
      tag: { select: { name: true, audienceKey: true, systemKey: true } },
    },
    orderBy: { createdAt: 'desc' },
  });
  const suppressedDialog = await tx.telegramCrmConversation.findFirst({
    where: { ...conversations, audienceSuppressed: true }, select: { id: true },
  });
  const existing = assignments.length || suppressedDialog ? await tx.telegramAdvertiserTagAssignment.findMany({
    where: { workspaceId, advertiserId: contactId },
    select: {
      tagId: true, assignedByUserId: true, audienceSource: true, audiencePriceAt: true, audiencePriceMessageId: true, audiencePriceEditedAt: true, audiencePriceTextHash: true,
      tag: { select: { name: true, audienceKey: true, systemKey: true } },
    },
  }) : [];
  const explicitExisting = existing.some((row) => audienceSide(row.tag) && audiencePriority(row) === 3);
  const suppressionWins = targetSuppressed || Boolean(suppressedDialog && !explicitExisting);
  if (suppressionWins && !targetSuppressed) {
    await tx.telegramAdvertiserTagAssignment.deleteMany({ where: { workspaceId, advertiserId: contactId, tagId: { in: existing.filter((row) => audienceSide(row.tag)).map((row) => row.tagId) } } });
    await tx.telegramAdvertiser.update({ where: { id: contactId }, data: { audienceSuppressed: true } });
  }
  if (suppressedDialog) {
    await tx.telegramCrmConversation.updateMany({
      where: { ...conversations, audienceSuppressed: true },
      data: { audienceSuppressed: false },
    });
  }
  if (assignments.length) {
    const manualExisting = existing.find(
      (row) => row.assignedByUserId && audienceSide(row.tag),
    );
    const manualDialog = assignments.find(
      (row) => row.assignedByUserId && audienceSide(row.tag),
    );
    const selected = [...existing, ...assignments].filter((row) => audienceSide(row.tag))
      .reduce<(typeof assignments)[number] | (typeof existing)[number] | undefined>(
        (best, row) => !best || compareAudienceAssignments(row, best) > 0 ? row : best, undefined,
      );
    let selectedSide = audienceSide(selected?.tag);
    if (selectedSide) {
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
      !manualExisting && !manualDialog && selectedSide === 'внут' &&
      selected && audiencePriority(selected) === 2 &&
      assignments.some((row) => audienceSide(row.tag) === 'внеш' && audiencePriority(row) === 2)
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
      if (suppressionWins) return false;
      if (selectedSide && selectedSide !== currentSide) return false;
      selectedSide = currentSide;
      return true;
    });
    await tx.telegramAdvertiserTagAssignment.createMany({
      data: transferable.map(({ tagId, assignedByUserId, audienceSource, audiencePriceAt, audiencePriceMessageId, audiencePriceEditedAt, audiencePriceTextHash }) => ({
        workspaceId,
        advertiserId: contactId,
        tagId,
        assignedByUserId,
        audienceSource,
        audiencePriceAt,
        audiencePriceMessageId,
        audiencePriceEditedAt,
        audiencePriceTextHash,
      })),
      skipDuplicates: true,
    });
    for (const assignment of transferable) {
      const current = existing.find((row) => row.tagId === assignment.tagId);
      if (audienceSide(assignment.tag) && current && compareAudienceAssignments(assignment, current) > 0) {
        await tx.telegramAdvertiserTagAssignment.updateMany({
          where: { workspaceId, advertiserId: contactId, tagId: assignment.tagId },
          data: { assignedByUserId: assignment.assignedByUserId, audienceSource: assignment.audienceSource, audiencePriceAt: assignment.audiencePriceAt, audiencePriceMessageId: assignment.audiencePriceMessageId, audiencePriceEditedAt: assignment.audiencePriceEditedAt, audiencePriceTextHash: assignment.audiencePriceTextHash },
        });
      }
      if (!audienceSide(assignment.tag) && assignment.assignedByUserId) {
        await tx.telegramAdvertiserTagAssignment.updateMany({
          where: { workspaceId, advertiserId: contactId, tagId: assignment.tagId, assignedByUserId: null },
          data: { assignedByUserId: assignment.assignedByUserId },
        });
      }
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
