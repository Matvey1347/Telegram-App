import { Injectable, Optional } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { ResponseCacheService } from '../../../common/response-cache.service';
import { TelegramCrmAudienceOfferService } from './telegram-crm-audience-offer.service';
import { lockCrmTagSettings } from './telegram-crm-system-tags.service';
import { AUDIENCE_TAG_WHERE } from './telegram-crm-audience-tag';
import { TelegramCrmEventHub } from './telegram-crm-event-hub.service';
import { TelegramCrmAudienceReconcileService } from './telegram-crm-audience-reconcile.service';

@Injectable()
export class TelegramCrmAudienceAssignmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly offers: TelegramCrmAudienceOfferService,
    @Optional() private readonly cache?: ResponseCacheService,
    @Optional() private readonly events?: TelegramCrmEventHub,
    @Optional()
    private readonly reconcile?: TelegramCrmAudienceReconcileService,
  ) {}

  async process(workspaceId: string, messageId: string): Promise<boolean> {
    return (await this.processDetailed(workspaceId, messageId)).changed;
  }

  async processDetailed(workspaceId: string, messageId: string) {
    const message = await this.prisma.telegramCrmMessage.findFirst({
      where: {
        id: messageId,
        workspaceId,
        direction: 'OUTBOUND',
        deletedAt: null,
        hiddenByHistoryDeletion: false,
      },
      select: {
        text: true,
        sentAt: true,
        editedAt: true,
        conversationId: true,
      },
    });
    if (!message?.text)
      return { changed: false, currentCpm: false, approximateViews: false };
    const legacy =
      await this.prisma.telegramCrmConversationTagAssignment.findFirst({
        where: {
          workspaceId,
          conversationId: message.conversationId,
          tag: AUDIENCE_TAG_WHERE,
          conversation: { contactId: { not: null } },
        },
        select: { tagId: true },
      });
    if (legacy) {
      await (
        this.reconcile ?? new TelegramCrmAudienceReconcileService(this.prisma)
      ).process(workspaceId, message.conversationId, true);
      const unresolved =
        await this.prisma.telegramCrmConversationTagAssignment.findFirst({
          where: {
            workspaceId,
            conversationId: message.conversationId,
            tag: AUDIENCE_TAG_WHERE,
            conversation: { contactId: { not: null } },
          },
          select: { tagId: true },
        });
      if (unresolved)
        return { changed: false, currentCpm: false, approximateViews: false };
    }
    const textHash = createHash('sha256').update(message.text).digest('hex');
    const result = await this.offers.classify(
      workspaceId,
      message.text,
      message.sentAt,
    );
    if (!result)
      return { changed: false, currentCpm: false, approximateViews: false };
    const changed = await this.prisma.$transaction(async (tx) => {
      await lockCrmTagSettings(tx, workspaceId);
      await tx.$queryRaw`SELECT "id" FROM "TelegramCrmConversation" WHERE "id" = ${message.conversationId} AND "workspaceId" = ${workspaceId} FOR UPDATE`;
      const [current] = await tx.$queryRaw<
        Array<{
          text: string | null;
          sentAt: Date;
          editedAt: Date | null;
          conversationId: string;
          deletedAt: Date | null;
          hiddenByHistoryDeletion: boolean;
          direction: string;
        }>
      >`
        SELECT "text", "sentAt", "editedAt", "conversationId", "deletedAt", "hiddenByHistoryDeletion", "direction"
        FROM "TelegramCrmMessage" WHERE "id" = ${messageId} AND "workspaceId" = ${workspaceId} FOR UPDATE
      `;
      if (
        !current ||
        current.deletedAt ||
        current.hiddenByHistoryDeletion ||
        current.direction !== 'OUTBOUND' ||
        current.text !== message.text ||
        current.sentAt.getTime() !== message.sentAt.getTime() ||
        current.editedAt?.getTime() !== message.editedAt?.getTime() ||
        current.conversationId !== message.conversationId
      )
        return false;
      const conversation = await tx.telegramCrmConversation.findFirst({
        where: { id: message.conversationId, workspaceId },
        select: {
          contactId: true,
          audienceSuppressed: true,
          contact: { select: { audienceSuppressed: true } },
        },
      });
      if (!conversation) return false;
      if (
        conversation.contactId
          ? conversation.contact?.audienceSuppressed
          : conversation.audienceSuppressed
      )
        return false;
      const assignments = conversation.contactId
        ? await tx.telegramAdvertiserTagAssignment.findMany({
            where: {
              workspaceId,
              advertiserId: conversation.contactId,
              tag: AUDIENCE_TAG_WHERE,
            },
            select: {
              tagId: true,
              audienceSource: true,
              assignedByUserId: true,
              audiencePriceAt: true,
              audiencePriceMessageId: true,
              audiencePriceEditedAt: true,
              audiencePriceTextHash: true,
            },
            take: 2,
          })
        : await tx.telegramCrmConversationTagAssignment.findMany({
            where: {
              workspaceId,
              conversationId: message.conversationId,
              tag: AUDIENCE_TAG_WHERE,
            },
            select: {
              tagId: true,
              audienceSource: true,
              assignedByUserId: true,
              audiencePriceAt: true,
              audiencePriceMessageId: true,
              audiencePriceEditedAt: true,
              audiencePriceTextHash: true,
            },
            take: 2,
          });
      if (assignments.length > 1) return false;
      const existing = assignments[0];
      if (existing) {
        const newerPrice =
          existing.audienceSource === 'PRICE_OFFER' &&
          existing.audiencePriceAt &&
          (message.sentAt > existing.audiencePriceAt ||
            (message.sentAt.getTime() === existing.audiencePriceAt.getTime() &&
              (messageId > (existing.audiencePriceMessageId ?? '') ||
                (messageId === existing.audiencePriceMessageId &&
                  ((message.editedAt?.getTime() ?? 0) >
                    (existing.audiencePriceEditedAt?.getTime() ?? 0) ||
                    ((message.editedAt?.getTime() ?? 0) ===
                      (existing.audiencePriceEditedAt?.getTime() ?? 0) &&
                      textHash !== existing.audiencePriceTextHash))))));
        if (
          existing.assignedByUserId ||
          (existing.audienceSource !== 'LEAD_SEARCH' && !newerPrice)
        )
          return false;
      }
      const tag =
        (await tx.telegramAdvertiserTag.findFirst({
          where: { workspaceId, audienceKey: result.side, systemKey: null },
          select: { id: true },
        })) ??
        (await tx.telegramAdvertiserTag.findFirst({
          where: {
            workspaceId,
            audienceKey: null,
            systemKey: null,
            name: { equals: result.side, mode: 'insensitive' },
          },
          select: { id: true },
        }));
      if (!tag) return false;
      const source = {
        audienceSource: 'PRICE_OFFER',
        audiencePriceAt: message.sentAt,
        audiencePriceMessageId: messageId,
        audiencePriceEditedAt: message.editedAt,
        audiencePriceTextHash: textHash,
      };
      if (existing) {
        if (existing.tagId === tag.id) {
          const updated = conversation.contactId
            ? await tx.telegramAdvertiserTagAssignment.updateMany({
                where: {
                  workspaceId,
                  advertiserId: conversation.contactId,
                  tagId: tag.id,
                  audienceSource: existing.audienceSource,
                  assignedByUserId: null,
                },
                data: source,
              })
            : await tx.telegramCrmConversationTagAssignment.updateMany({
                where: {
                  workspaceId,
                  conversationId: message.conversationId,
                  tagId: tag.id,
                  audienceSource: existing.audienceSource,
                  assignedByUserId: null,
                },
                data: source,
              });
          return updated.count > 0;
        }
        const removed = conversation.contactId
          ? await tx.telegramAdvertiserTagAssignment.deleteMany({
              where: {
                workspaceId,
                advertiserId: conversation.contactId,
                tagId: existing.tagId,
                audienceSource: existing.audienceSource,
                assignedByUserId: null,
              },
            })
          : await tx.telegramCrmConversationTagAssignment.deleteMany({
              where: {
                workspaceId,
                conversationId: message.conversationId,
                tagId: existing.tagId,
                audienceSource: existing.audienceSource,
                assignedByUserId: null,
              },
            });
        if (removed.count === 0) return false;
      }
      const inserted = conversation.contactId
        ? await tx.telegramAdvertiserTagAssignment.createMany({
            data: [
              {
                workspaceId,
                advertiserId: conversation.contactId,
                tagId: tag.id,
                ...source,
              },
            ],
            skipDuplicates: true,
          })
        : await tx.telegramCrmConversationTagAssignment.createMany({
            data: [
              {
                workspaceId,
                conversationId: message.conversationId,
                tagId: tag.id,
                ...source,
              },
            ],
            skipDuplicates: true,
          });
      return inserted.count > 0;
    });
    if (changed) {
      this.cache?.clearWorkspacePath(workspaceId, '/telegram-crm/contacts');
      if (this.events?.observed) {
        const conversation =
          await this.prisma.telegramCrmConversation.findFirst({
            where: { id: message.conversationId, workspaceId },
            select: {
              contactId: true,
              contact: { select: { ownerMemberId: true } },
            },
          });
        if (conversation?.contactId)
          this.events.emit({
            type: 'contact.updated',
            workspaceId,
            contactId: conversation.contactId,
            ownerMemberId: conversation.contact?.ownerMemberId ?? null,
            occurredAt: new Date().toISOString(),
            tagsChanged: true,
          });
        else if (conversation)
          this.events.emit({
            type: 'conversation.metadataChanged',
            workspaceId,
            conversationId: message.conversationId,
            ownerMemberId: null,
            occurredAt: new Date().toISOString(),
            tagsChanged: true,
          });
      }
    }
    return {
      changed,
      currentCpm: result.currentCpm,
      approximateViews: result.approximateViews,
    };
  }
}
