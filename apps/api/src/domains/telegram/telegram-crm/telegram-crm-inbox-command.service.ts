import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type {
  CrmInboxPromotionResult,
  CrmInboxStateResult,
} from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import {
  PromoteCrmInboxPeerDto,
  SetCrmInboxStateDto,
} from './telegram-crm-inbox.dto';
import { crmContactSelect, mapCrmContact } from './telegram-crm-contact.mapper';
import { TelegramCrmEventHub } from './telegram-crm-event-hub.service';
import { crmConversationWriteScope } from './telegram-crm-contact-write-access';
import { lockCrmTagSettings } from './telegram-crm-system-tags.service';
import { findCanonicalAdvertiser } from './telegram-advertiser-identity-resolver';

const latestDate = (...values: Array<Date | null>) => {
  const timestamps = values.flatMap((value) =>
    value ? [value.getTime()] : [],
  );
  return timestamps.length ? new Date(Math.max(...timestamps)) : null;
};

@Injectable()
export class TelegramCrmInboxCommandService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly events: TelegramCrmEventHub,
  ) {}

  async promote(
    userId: string,
    peerId: string,
    dto: PromoteCrmInboxPeerDto,
  ): Promise<CrmInboxPromotionResult> {
    const access = await this.authorization.require(
      userId,
      'adSales.crm.editAny',
    );
    const result = await this.prisma.$transaction(async (tx) => {
      const peer = await tx.telegramCrmPeer.findFirst({
        where: { id: peerId, workspaceId: access.workspaceId },
        select: {
          id: true,
          contactId: true,
          username: true,
          firstName: true,
          lastName: true,
          telegramUserId: true,
        },
      });
      if (!peer) throw new NotFoundException('CRM Inbox peer not found');
      if (peer.contactId)
        throw new ConflictException('CRM Inbox peer is already promoted');
      // Use the same lock order as conversation tag edits before linking rows.
      await lockCrmTagSettings(tx, access.workspaceId);
      const signals = await tx.telegramCrmConversation.aggregate({
        where: {
          workspaceId: access.workspaceId,
          telegramCrmPeerId: peer.id,
        },
        _max: {
          lastMessageAt: true,
          lastInboundAt: true,
          lastOutboundAt: true,
        },
      });
      const displayName =
        [peer.firstName, peer.lastName].filter(Boolean).join(' ').trim() ||
        (peer.username
          ? `@${peer.username}`
          : `Telegram ${peer.telegramUserId}`);
      const identity = {
        workspaceId: access.workspaceId,
        username: peer.username?.replace(/^@+/, '').toLowerCase() ?? null,
        phone: null,
        email: null,
        // A Telegram display name is not an identity: different peers may share it.
        displayName: null,
        requireNoPeers: true,
      };
      const candidate = await findCanonicalAdvertiser(tx.telegramAdvertiser, identity);
      // The unlinked peer is unique by Telegram user ID in this workspace.
      // A card already linked to a different peer cannot be identified by a
      // reusable username alone.
      const locked = candidate ? await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "TelegramAdvertiser" WHERE "id" = ${candidate.id} AND "workspaceId" = ${access.workspaceId} FOR UPDATE` : [];
      const verified = candidate && locked.length ? await findCanonicalAdvertiser(tx.telegramAdvertiser, { ...identity, advertiserId: candidate.id }) : null;
      const existing = verified && !(await tx.telegramCrmPeer.count({
        where: { workspaceId: access.workspaceId, contactId: verified.id },
      })) ? verified : null;
      const contact = existing
        ? await tx.telegramAdvertiser.findUniqueOrThrow({
            where: { id: existing.id },
            select: crmContactSelect,
          })
        : await tx.telegramAdvertiser.create({
            data: {
              workspaceId: access.workspaceId,
              displayName,
              telegramUsername: peer.username,
              stage: dto.stage,
              ownerMemberId: access.memberId,
              createdByUserId: userId,
              source: 'TELEGRAM_INBOX',
              lastContactAt: latestDate(
                signals._max.lastMessageAt,
                signals._max.lastInboundAt,
                signals._max.lastOutboundAt,
              ),
              lastInboundAt: signals._max.lastInboundAt,
              lastOutboundAt: signals._max.lastOutboundAt,
            },
            select: crmContactSelect,
          });
      const claimed = await tx.telegramCrmPeer.updateMany({
        where: {
          id: peer.id,
          workspaceId: access.workspaceId,
          contactId: null,
        },
        data: { contactId: contact.id },
      });
      if (claimed.count !== 1) {
        throw new ConflictException('CRM Inbox peer is already promoted');
      }
      const linked = await tx.telegramCrmConversation.updateMany({
        where: {
          workspaceId: access.workspaceId,
          telegramCrmPeerId: peer.id,
          contactId: null,
        },
        data: { contactId: contact.id },
      });
      const promoted = linked.count
        ? await this.transferConversationOrganization(tx, {
            workspaceId: access.workspaceId,
            telegramCrmPeerId: peer.id,
            contactId: contact.id,
            userId,
            transferStatus: !existing || (contact.manualSalesStatus === null && contact.salesStatusChangedAt === null),
          })
        : undefined;
      return { contact: promoted ?? contact, linkedConversationCount: linked.count };
    });
    this.events.emit({
      type: 'contact.updated',
      workspaceId: access.workspaceId,
      occurredAt: new Date().toISOString(),
      contactId: result.contact.id,
      ownerMemberId: result.contact.ownerMemberId,
    });
    this.events.emit({
      type: 'inbox.updated',
      workspaceId: access.workspaceId,
      occurredAt: new Date().toISOString(),
      peerId,
      contactId: null,
      ownerMemberId: null,
      conversation: null,
    });
    return {
      contact: mapCrmContact(result.contact),
      peerId,
      linkedConversationCount: result.linkedConversationCount,
    };
  }

  private async transferConversationOrganization(
    tx: Prisma.TransactionClient,
    { workspaceId, telegramCrmPeerId, contactId, userId, transferStatus }: {
      workspaceId: string;
      telegramCrmPeerId: string;
      contactId: string;
      userId: string;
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
      select: { tagId: true },
      distinct: ['tagId'],
    });
    if (assignments.length) {
      await tx.telegramAdvertiserTagAssignment.createMany({
        data: assignments.map(({ tagId }) => ({ workspaceId, advertiserId: contactId, tagId, assignedByUserId: userId })),
        skipDuplicates: true,
      });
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

  async setArchived(userId: string, conversationId: string, archived: boolean) {
    const { workspaceId, ownerMemberId } = await crmConversationWriteScope(this.authorization, userId);
    const state = archived ? 'ARCHIVED' : 'ACTIVE';
    const previous = archived ? 'ACTIVE' : 'ARCHIVED';
    const where = {
      id: conversationId,
      workspaceId,
      ...(ownerMemberId ? { contact: { ownerMemberId } } : {}),
    };
    const changed = await this.prisma.$transaction(async (tx) => {
      const conversation = await tx.telegramCrmConversation.findFirst({
        where,
        select: { state: true, contact: { select: { ownerMemberId: true } } },
      });
      if (!conversation) throw new NotFoundException('CRM conversation not found');
      if (conversation.state !== previous && conversation.state !== state) {
        throw new ConflictException('CRM conversation cannot be archived or restored');
      }
      if (conversation.state === state) return null;
      const update = await tx.telegramCrmConversation.updateMany({
        where: { ...where, state: previous },
        data: { state },
      });
      if (!update.count) {
        const current = await tx.telegramCrmConversation.findFirst({
          where,
          select: { state: true },
        });
        if (!current) throw new NotFoundException('CRM conversation not found');
        if (current.state === state) return null;
        throw new ConflictException('CRM conversation state changed');
      }
      return { ownerMemberId: conversation.contact?.ownerMemberId ?? null };
    });
    if (changed) {
      this.events.emit({
        type: 'conversation.metadataChanged',
        workspaceId,
        conversationId,
        ownerMemberId: changed.ownerMemberId,
        occurredAt: new Date().toISOString(),
        state,
      });
    }
    return { state };
  }

  async setState(
    userId: string,
    peerId: string,
    dto: SetCrmInboxStateDto,
  ): Promise<CrmInboxStateResult> {
    const access = await this.authorization.require(
      userId,
      'adSales.crm.editAny',
    );
    const peer = await this.prisma.telegramCrmPeer.findFirst({
      where: { id: peerId, workspaceId: access.workspaceId, contactId: null },
      select: { id: true },
    });
    if (!peer) throw new NotFoundException('CRM Inbox peer not found');
    const changed = await this.prisma.telegramCrmConversation.updateMany({
      where: {
        workspaceId: access.workspaceId,
        telegramCrmPeerId: peer.id,
        NOT: { state: dto.state },
      },
      data: { state: dto.state },
    });
    if (changed.count) {
      this.events.emit({
        type: 'inbox.updated',
        workspaceId: access.workspaceId,
        occurredAt: new Date().toISOString(),
        peerId,
        contactId: null,
        ownerMemberId: null,
        conversation: null,
      });
    }
    return {
      peerId,
      state: dto.state,
      changedConversationCount: changed.count,
    };
  }
}
