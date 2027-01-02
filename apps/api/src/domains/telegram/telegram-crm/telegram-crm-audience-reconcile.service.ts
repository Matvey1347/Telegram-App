import { Injectable, Optional } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { ResponseCacheService } from '../../../common/response-cache.service';
import {
  AUDIENCE_TAG_WHERE,
  audiencePriority,
  audienceSide,
  compareAudienceAssignments,
} from './telegram-crm-audience-tag';
import { TelegramCrmEventHub } from './telegram-crm-event-hub.service';
import { lockCrmTagSettings } from './telegram-crm-system-tags.service';

const select = {
  tagId: true,
  assignedByUserId: true,
  audienceSource: true,
  audiencePriceAt: true,
  audiencePriceMessageId: true,
  audiencePriceEditedAt: true,
  audiencePriceTextHash: true,
  tag: { select: { name: true, audienceKey: true, systemKey: true } },
} as const;

@Injectable()
export class TelegramCrmAudienceReconcileService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly cache?: ResponseCacheService,
    @Optional() private readonly events?: TelegramCrmEventHub,
  ) {}

  async process(workspaceId: string, conversationId: string, force = false) {
    const changedContact = await this.prisma.$transaction(async (tx) => {
      await lockCrmTagSettings(tx, workspaceId);
      const [conversation] = await tx.$queryRaw<
        Array<{
          contactId: string | null;
          audienceReconcilePending: boolean;
          audienceSuppressed: boolean;
        }>
      >`
        SELECT "contactId", "audienceReconcilePending", "audienceSuppressed" FROM "TelegramCrmConversation"
        WHERE "id" = ${conversationId} AND "workspaceId" = ${workspaceId} FOR UPDATE
      `;
      if (!conversation || (!force && !conversation.audienceReconcilePending))
        return null;
      const contactId = conversation.contactId;
      if (contactId) {
        const [target, source] = await Promise.all([
          tx.telegramAdvertiserTagAssignment.findMany({
            where: {
              workspaceId,
              advertiserId: contactId,
              tag: AUDIENCE_TAG_WHERE,
            },
            select,
          }),
          tx.telegramCrmConversationTagAssignment.findMany({
            where: { workspaceId, conversationId, tag: AUDIENCE_TAG_WHERE },
            select,
          }),
        ]);
        const contact = await tx.telegramAdvertiser.findFirstOrThrow({
          where: { id: contactId, workspaceId },
          select: { audienceSuppressed: true },
        });
        const targetManual = target.some((row) => audiencePriority(row) === 3);
        const suppressionWins =
          contact.audienceSuppressed ||
          (conversation.audienceSuppressed && !targetManual);
        if (suppressionWins && !contact.audienceSuppressed) {
          await tx.telegramAdvertiserTagAssignment.deleteMany({
            where: {
              workspaceId,
              advertiserId: contactId,
              tag: AUDIENCE_TAG_WHERE,
            },
          });
          await tx.telegramAdvertiser.update({
            where: { id: contactId },
            data: { audienceSuppressed: true },
          });
        }
        // Existing conflicts need the dedicated repair path; do not guess here.
        if (
          !suppressionWins &&
          target.length <= 1 &&
          source.length <= 1 &&
          source.length
        ) {
          const current = target[0];
          const incoming = source[0];
          const sameSide =
            !current ||
            audienceSide(current.tag) === audienceSide(incoming.tag);
          const sourceWins =
            !current || compareAudienceAssignments(incoming, current) > 0;
          const ambiguous =
            current &&
            !sameSide &&
            compareAudienceAssignments(incoming, current) === 0;
          if (!ambiguous) {
            if (sourceWins && current && !sameSide)
              await tx.telegramAdvertiserTagAssignment.deleteMany({
                where: {
                  workspaceId,
                  advertiserId: contactId,
                  tagId: current.tagId,
                },
              });
            if (sourceWins) {
              const {
                tagId,
                assignedByUserId,
                audienceSource,
                audiencePriceAt,
                audiencePriceMessageId,
                audiencePriceEditedAt,
                audiencePriceTextHash,
              } = incoming;
              await tx.telegramAdvertiserTagAssignment.upsert({
                where: {
                  advertiserId_tagId: { advertiserId: contactId, tagId },
                },
                create: {
                  workspaceId,
                  advertiserId: contactId,
                  tagId,
                  assignedByUserId,
                  audienceSource,
                  audiencePriceAt,
                  audiencePriceMessageId,
                  audiencePriceEditedAt,
                  audiencePriceTextHash,
                },
                update: {
                  assignedByUserId,
                  audienceSource,
                  audiencePriceAt,
                  audiencePriceMessageId,
                  audiencePriceEditedAt,
                  audiencePriceTextHash,
                },
              });
            }
            await tx.telegramCrmConversationTagAssignment.deleteMany({
              where: { workspaceId, conversationId, tagId: incoming.tagId },
            });
          }
        }
      }
      await tx.telegramCrmConversation.update({
        where: { id: conversationId },
        data: {
          audienceReconcilePending: false,
          audienceReconcileRetryAt: null,
          ...(contactId ? { audienceSuppressed: false } : {}),
        },
      });
      return contactId;
    });
    if (changedContact) {
      this.cache?.clearWorkspacePath(workspaceId, '/telegram-crm/contacts');
      if (this.events?.observed)
        this.events.emit({
          type: 'contact.updated',
          workspaceId,
          contactId: changedContact,
          ownerMemberId: null,
          occurredAt: new Date().toISOString(),
          tagsChanged: true,
        });
    }
  }
}
