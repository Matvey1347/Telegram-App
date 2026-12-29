import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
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
import { mapCrmContact } from './telegram-crm-contact.mapper';
import { TelegramCrmEventHub } from './telegram-crm-event-hub.service';
import { crmConversationWriteScope } from './telegram-crm-contact-write-access';
import { ensureCrmPeerCard } from './telegram-crm-peer-card';
import { retryCrmDeadlock } from './telegram-crm-shared-status';

@Injectable()
export class TelegramCrmInboxCommandService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly events: TelegramCrmEventHub,
  ) {}

  /** Returns the person's card, creating it when there is none. Safe to repeat. */
  async promote(
    userId: string,
    peerId: string,
    dto: PromoteCrmInboxPeerDto,
  ): Promise<CrmInboxPromotionResult> {
    const access = await this.authorization.require(
      userId,
      'adSales.crm.editAny',
    );
    const result = await retryCrmDeadlock(() =>
      this.prisma.$transaction((tx) =>
        ensureCrmPeerCard(tx, {
          workspaceId: access.workspaceId,
          peerId,
          stage: dto.stage,
          fallback: { ownerMemberId: access.memberId, userId },
        }),
      ),
    );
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
