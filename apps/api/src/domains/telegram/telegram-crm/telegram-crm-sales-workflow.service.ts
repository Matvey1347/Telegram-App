import { assignLeadsInternalTag } from './telegram-crm-leads-internal-tag';
import { lockCrmTagSettings } from './telegram-crm-system-tags.service';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  deriveCrmSalesAttention,
  type CrmSalesStatusInput,
  type CrmSalesWorkflow,
} from '@telegram-system/shared';
import { ResponseCacheService } from '../../../common/response-cache.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { crmConversationWriteScope } from './telegram-crm-contact-write-access';
import { TelegramCrmEventHub } from './telegram-crm-event-hub.service';
import { loadNextCrmFollowUp } from '../telegram-ad-sales/telegram-ad-sales-crm-task-schedule';

const workflowSelect = {
  id: true,
  workspaceId: true,
  contactId: true,
  state: true,
  lastInboundAt: true,
  lastOutboundAt: true,
  manualSalesStatus: true,
  contact: {
    select: {
      id: true,
      ownerMemberId: true,
      manualSalesStatus: true,
      archivedAt: true,
      nextContactAt: true,
    },
  },
} satisfies Prisma.TelegramCrmConversationSelect;

@Injectable()
export class TelegramCrmSalesWorkflowService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly events: TelegramCrmEventHub,
    @Optional() private readonly responseCache?: ResponseCacheService,
  ) {}

  async read(
    userId: string,
    conversationId: string,
  ): Promise<CrmSalesWorkflow> {
    const access = await this.authorization.require(userId, 'adSales.crm.view');
    const scope = await this.authorization.scope(
      userId,
      'adSales.crm.viewOwn',
      'adSales.crm.viewAny',
    );
    const row = await this.prisma.telegramCrmConversation.findFirst({
      where: {
        id: conversationId,
        workspaceId: access.workspaceId,
        ...('assignedMemberId' in scope
          ? { contact: { ownerMemberId: scope.assignedMemberId } }
          : {}),
      },
      select: workflowSelect,
    });
    if (!row) throw new NotFoundException('CRM conversation not found');
    const [next, editAny, editOwn] = await Promise.all([
      row.contactId
        ? loadNextCrmFollowUp(this.prisma, row.workspaceId, row.contactId)
        : null,
      this.authorization.can(userId, 'adSales.crm.editAny'),
      this.authorization.can(userId, 'adSales.crm.editOwn'),
    ]);
    const canEdit = Boolean(
      editAny || (editOwn && row.contact?.ownerMemberId === access.memberId),
    );
    const manualStatus = (row.contact ? row.contact.manualSalesStatus : row.manualSalesStatus) ?? null;
    const nextContactAt =
      (next
        ? (next.snoozedUntil ?? next.remindAt ?? next.dueAt)
        : row.contact?.nextContactAt
      )?.toISOString() ?? null;
    const reason = !row.contactId
      ? 'UNLINKED'
      : row.state !== 'ACTIVE' || row.contact?.archivedAt
        ? 'INACTIVE'
        : manualStatus === 'DO_NOT_CONTACT' || manualStatus === 'CLOSED'
          ? manualStatus
          : null;
    return {
      conversationId: row.id,
      contactId: row.contactId,
      canEdit,
      manualStatus,
      conversationState: row.state,
      nextContactAt,
      attentionStatus: deriveCrmSalesAttention({
        state: row.state,
        manualStatus,
        archivedAt: row.contact?.archivedAt?.toISOString() ?? null,
        nextContactAt,
        lastInboundAt: row.lastInboundAt?.toISOString() ?? null,
        lastOutboundAt: row.lastOutboundAt?.toISOString() ?? null,
      }),
      nextFollowUp: next
        ? {
            id: next.id,
            title: next.title,
            dueAt: next.dueAt.toISOString(),
            remindAt: next.remindAt?.toISOString() ?? null,
            snoozedUntil: next.snoozedUntil?.toISOString() ?? null,
            effectiveAt: (
              next.snoozedUntil ??
              next.remindAt ??
              next.dueAt
            ).toISOString(),
            assignedMemberId: next.assignedMemberId,
            status: next.status as 'OPEN' | 'IN_PROGRESS',
          }
        : null,
      commercialOutreachAllowed: reason === null,
      outreachBlockedReason: reason,
    };
  }

  async setStatus(
    userId: string,
    conversationId: string,
    input: CrmSalesStatusInput,
  ) {
    const { workspaceId, ownerMemberId } = await crmConversationWriteScope(this.authorization, userId);
    let tagRefresh: { contactId?: string; ownerMemberId: string | null } | undefined;
    const changed = await this.prisma.$transaction(async (tx) => {
      if (input.manualStatus === 'LEADS') await lockCrmTagSettings(tx, workspaceId);
      const conversation = await tx.telegramCrmConversation.findFirst({
        where: { id: conversationId, workspaceId: workspaceId },
        select: { contactId: true, state: true },
      });
      if (!conversation)
        throw new NotFoundException('CRM conversation not found');
      if (conversation.state === 'ARCHIVED') {
        throw new ConflictException('Restore the conversation before changing its status');
      }
      if (!conversation.contactId) {
        if (ownerMemberId) throw new NotFoundException('CRM conversation not found');
        if (input.manualStatus === 'DO_NOT_CONTACT') {
          throw new BadRequestException('Do not contact requires a linked CRM contact');
        }
        const [current] = await tx.$queryRaw<Array<{ manualSalesStatus: CrmSalesStatusInput['manualStatus'] }>>
          `SELECT "manualSalesStatus" FROM "TelegramCrmConversation"
            WHERE "id" = ${conversationId} AND "workspaceId" = ${workspaceId} AND "contactId" IS NULL
            FOR UPDATE`;
        if (!current) throw new ConflictException('CRM conversation was linked to a contact');
        if (input.manualStatus === 'LEADS' && await assignLeadsInternalTag(tx, workspaceId, { conversationId })) tagRefresh = { ownerMemberId: null };
        if (current.manualSalesStatus === input.manualStatus) return null;
        const salesStatusChangedAt = new Date();
        await tx.telegramCrmConversation.update({
          where: { id: conversationId, workspaceId, contactId: null },
          data: { manualSalesStatus: input.manualStatus, salesStatusChangedAt },
        });
        return { conversationId, salesStatusChangedAt, manualSalesStatus: input.manualStatus };
      }
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "TelegramAdvertiser" WHERE "id" = ${conversation.contactId} AND "workspaceId" = ${workspaceId} FOR UPDATE`,
      );
      const contact = await tx.telegramAdvertiser.findFirst({
        where: {
          id: conversation.contactId,
          workspaceId: workspaceId,
          ...(ownerMemberId ? { ownerMemberId } : {}),
        },
        select: {
          id: true,
          ownerMemberId: true,
          manualSalesStatus: true,
          archivedAt: true,
          nextContactAt: true,
        },
      });
      if (!contact) throw new NotFoundException('CRM client not found');
      if (input.manualStatus === 'LEADS' && await assignLeadsInternalTag(tx, workspaceId, { contactId: contact.id })) tagRefresh = { contactId: contact.id, ownerMemberId: contact.ownerMemberId };
      if (contact.manualSalesStatus === input.manualStatus) return null;
      const updated = await tx.telegramAdvertiser.update({
        where: { id: contact.id, workspaceId: workspaceId },
        data: { manualSalesStatus: input.manualStatus, salesStatusChangedAt: new Date() },
        select: {
          id: true,
          ownerMemberId: true,
          manualSalesStatus: true,
          salesStatusChangedAt: true,
          archivedAt: true,
          nextContactAt: true,
        },
      });
      await tx.telegramAdvertiserActivity.create({
        data: {
          workspaceId: workspaceId,
          advertiserId: contact.id,
          actorUserId: userId,
          type: 'STATUS_CHANGED',
          title: 'Sales status changed',
          description: `${contact.manualSalesStatus ?? 'AUTOMATIC'} → ${input.manualStatus ?? 'AUTOMATIC'}`,
          occurredAt: new Date(),
        },
      });
      return updated;
    });
    if (changed && 'conversationId' in changed) {
      this.events.emit({
        type: 'conversation.metadataChanged',
        workspaceId,
        conversationId,
        ownerMemberId: null,
        occurredAt: new Date().toISOString(),
        manualSalesStatus: changed.manualSalesStatus,
        tagsChanged: Boolean(tagRefresh),
        salesStatusChangedAt: changed.salesStatusChangedAt.toISOString(),
      });
    } else if (changed)
      this.events.emit({
        type: 'contact.updated',
        workspaceId: workspaceId,
        contactId: changed.id,
        ownerMemberId: changed.ownerMemberId,
        occurredAt: new Date().toISOString(),
        manualSalesStatus: changed.manualSalesStatus,
        tagsChanged: Boolean(tagRefresh),
        salesStatusChangedAt: changed.salesStatusChangedAt?.toISOString(),
        nextContactAt: changed.nextContactAt?.toISOString() ?? null,
        archivedAt: changed.archivedAt?.toISOString() ?? null,
      });
    if (tagRefresh) {
      this.responseCache?.clearWorkspacePath(workspaceId, '/telegram-crm/contacts');
      if (!changed) {
        if (tagRefresh.contactId) this.events.emit({ type: 'contact.updated', workspaceId, contactId: tagRefresh.contactId, ownerMemberId: tagRefresh.ownerMemberId, occurredAt: new Date().toISOString(), tagsChanged: true });
        else this.events.emit({ type: 'conversation.metadataChanged', workspaceId, conversationId, ownerMemberId: null, occurredAt: new Date().toISOString(), tagsChanged: true });
      }
    }
    return this.read(userId, conversationId);
  }
}
