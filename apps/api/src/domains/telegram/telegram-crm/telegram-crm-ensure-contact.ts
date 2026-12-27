import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/** Caller must end the transaction before editing an already existing contact. */
export async function ensureNewCrmContact(tx: Prisma.TransactionClient, input: {
  workspaceId: string; conversationId: string; userId: string | null; ownerMemberId: string | null;
}) {
  const { workspaceId, conversationId, userId, ownerMemberId } = input;
  const initial = await tx.telegramCrmConversation.findFirst({
    where: { id: conversationId, workspaceId }, select: { telegramCrmPeerId: true },
  });
  if (!initial) throw new NotFoundException('CRM conversation not found');

  // Match live message writes: conversations in id order, then peer, then a
  // newly inserted contact. Never lock an existing contact in this transaction.
  await tx.$queryRaw(Prisma.sql`
    SELECT id FROM "TelegramCrmConversation"
    WHERE "workspaceId" = ${workspaceId} AND "telegramCrmPeerId" = ${initial.telegramCrmPeerId}
    ORDER BY id FOR UPDATE
  `);
  await tx.$queryRaw(Prisma.sql`
    SELECT id FROM "TelegramCrmPeer"
    WHERE id = ${initial.telegramCrmPeerId} AND "workspaceId" = ${workspaceId} FOR UPDATE
  `);
  const peer = await tx.telegramCrmPeer.findFirst({
    where: { id: initial.telegramCrmPeerId, workspaceId },
    select: { id: true, contactId: true, telegramUserId: true, username: true, firstName: true, lastName: true, photoUrl: true },
  });
  if (!peer) throw new NotFoundException('CRM peer not found');
  if (peer.contactId) return { contactId: peer.contactId, created: false };
  const chat = await tx.telegramCrmConversation.findFirst({
    where: { id: conversationId, workspaceId, telegramCrmPeerId: peer.id },
    select: { contactId: true, state: true },
  });
  if (!chat) throw new NotFoundException('CRM conversation not found');
  if (chat.contactId) throw new ConflictException('CRM conversation changed; refresh and try again');
  if (chat.state === 'ARCHIVED') throw new ConflictException('Restore the conversation before changing its status');
  if (peer.telegramUserId === '777000' || /bot$/i.test(peer.username?.replace(/^@/, '') ?? '')) {
    throw new BadRequestException('CRM client is unavailable for this conversation');
  }
  const decision = await tx.telegramCrmConversation.findFirst({
    where: { workspaceId, telegramCrmPeerId: peer.id, contactId: null,
      OR: [{ manualSalesStatus: { not: null } }, { salesStatusChangedAt: { not: null } }] },
    orderBy: [{ salesStatusChangedAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
    select: { manualSalesStatus: true, salesStatusChangedAt: true },
  });
  const contact = await tx.telegramAdvertiser.create({ data: {
    workspaceId, ownerMemberId, createdByUserId: userId, source: 'TELEGRAM_INBOX',
    displayName: [peer.firstName, peer.lastName].filter(Boolean).join(' ').trim() || (peer.username ? `@${peer.username}` : `Telegram ${peer.telegramUserId}`),
    telegramUsername: peer.username, telegramPhotoUrl: peer.photoUrl,
    ...(decision ?? {}),
  } });
  await tx.telegramCrmPeer.update({ where: { id: peer.id }, data: { contactId: contact.id } });
  await tx.telegramCrmConversation.updateMany({
    where: { workspaceId, telegramCrmPeerId: peer.id, contactId: null },
    data: { contactId: contact.id, manualSalesStatus: null, salesStatusChangedAt: null },
  });
  return { contactId: contact.id, created: true };
}
