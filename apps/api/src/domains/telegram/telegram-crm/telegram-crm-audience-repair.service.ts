import { Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { ResponseCacheService } from '../../../common/response-cache.service';
import { TelegramCrmAudienceOfferService } from './telegram-crm-audience-offer.service';
import { resolveConflictingAudience } from './telegram-crm-audience-price';
import { lockCrmTagSettings } from './telegram-crm-system-tags.service';
import { AUDIENCE_TAG_WHERE, audienceSide } from './telegram-crm-audience-tag';
import { TelegramCrmEventHub } from './telegram-crm-event-hub.service';

type Target = { contactId: string } | { conversationId: string };
type Db = PrismaService | Prisma.TransactionClient;
const select = {
  tagId: true,
  createdAt: true,
  assignedByUserId: true,
  audienceSource: true,
  tag: { select: { name: true, audienceKey: true, systemKey: true } },
} as const;

@Injectable()
export class TelegramCrmAudienceRepairService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly offers: TelegramCrmAudienceOfferService,
    @Optional() private readonly cache?: ResponseCacheService,
    @Optional() private readonly events?: TelegramCrmEventHub,
  ) {}

  private assignments(db: Db, workspaceId: string, target: Target) {
    return 'contactId' in target
      ? db.telegramAdvertiserTagAssignment.findMany({
          where: {
            workspaceId,
            advertiserId: target.contactId,
            tag: AUDIENCE_TAG_WHERE,
          },
          select,
        })
      : db.telegramCrmConversationTagAssignment.findMany({
          where: {
            workspaceId,
            conversationId: target.conversationId,
            tag: AUDIENCE_TAG_WHERE,
          },
          select,
        });
  }

  async repair(
    workspaceId: string,
    target: Target,
    renew?: () => Promise<void>,
  ): Promise<boolean> {
    const original = await this.assignments(this.prisma, workspaceId, target);
    const side = (row: (typeof original)[number]) => audienceSide(row.tag);
    const internal = original.filter((row) => side(row) === 'внут');
    const external = original.filter((row) => side(row) === 'внеш');
    if (!internal.length || !external.length) return false;
    let priceSide: 'внут' | 'внеш' | null = null;
    let priceMessage: { id: string; text: string; sentAt: Date } | null = null;
    let cursor: string | undefined;
    for (;;) {
      const messages = await this.prisma.telegramCrmMessage.findMany({
        where: {
          workspaceId,
          direction: 'OUTBOUND',
          deletedAt: null,
          hiddenByHistoryDeletion: false,
          text: { not: null },
          ...('contactId' in target
            ? { conversation: { workspaceId, contactId: target.contactId } }
            : { conversationId: target.conversationId }),
        },
        select: { id: true, text: true, sentAt: true },
        orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
        take: 100,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      for (const message of messages) {
        await renew?.();
        if (
          !message.text ||
          !/(?:реклам|advertis|размещен|розміщ|канал)/iu.test(message.text) ||
          !/\d/u.test(message.text)
        )
          continue;
        const result = await this.offers.classify(
          workspaceId,
          message.text,
          message.sentAt,
        );
        if (result) {
          priceSide = result.side;
          priceMessage = {
            id: message.id,
            text: message.text,
            sentAt: message.sentAt,
          };
          break;
        }
      }
      if (priceSide || messages.length < 100) break;
      cursor = messages[messages.length - 1].id;
    }
    const latest = (rows: typeof original) =>
      new Date(Math.max(...rows.map((row) => row.createdAt.getTime())));
    const manualInternal = internal.filter((row) => row.assignedByUserId || row.audienceSource === 'MANUAL');
    const manualExternal = external.filter((row) => row.assignedByUserId || row.audienceSource === 'MANUAL');
    const winner = manualInternal.length && !manualExternal.length ? 'внут'
      : manualExternal.length && !manualInternal.length ? 'внеш'
      : manualInternal.length && manualExternal.length
        ? resolveConflictingAudience(null, latest(manualInternal), latest(manualExternal))
        : resolveConflictingAudience(priceSide, latest(internal), latest(external));
    if (!winner) return false;
    const losers = (winner === 'внут' ? external : internal).map(
      (row) => row.tagId,
    );
    const changed = await this.prisma.$transaction(async (tx) => {
      await lockCrmTagSettings(tx, workspaceId);
      const current = await this.assignments(tx, workspaceId, target);
      const signature = (rows: typeof original) =>
        rows
          .map(
            (row) => `${row.tagId}:${row.createdAt.toISOString()}:${side(row)}:${row.assignedByUserId ?? ''}:${'audienceSource' in row ? row.audienceSource ?? '' : ''}`,
          )
          .sort()
          .join('|');
      if (signature(original) !== signature(current)) return false;
      if (priceMessage) {
        const stillCurrent = await tx.telegramCrmMessage.findFirst({
          where: {
            id: priceMessage.id,
            workspaceId,
            direction: 'OUTBOUND',
            text: priceMessage.text,
            sentAt: priceMessage.sentAt,
            deletedAt: null,
            hiddenByHistoryDeletion: false,
          },
          select: { id: true },
        });
        if (!stillCurrent) return false;
      }
      const removed =
        'contactId' in target
          ? await tx.telegramAdvertiserTagAssignment.deleteMany({
              where: {
                workspaceId,
                advertiserId: target.contactId,
                tagId: { in: losers },
              },
            })
          : await tx.telegramCrmConversationTagAssignment.deleteMany({
              where: {
                workspaceId,
                conversationId: target.conversationId,
                tagId: { in: losers },
              },
            });
      return removed.count > 0;
    });
    if (changed) {
      this.cache?.clearWorkspacePath(workspaceId, '/telegram-crm/contacts');
      if (this.events?.observed) {
        if ('contactId' in target) {
          const contact = await this.prisma.telegramAdvertiser.findFirst({
            where: { workspaceId, id: target.contactId },
            select: { ownerMemberId: true },
          });
          if (contact)
            this.events.emit({
              type: 'contact.updated',
              workspaceId,
              contactId: target.contactId,
              ownerMemberId: contact.ownerMemberId,
              occurredAt: new Date().toISOString(),
              tagsChanged: true,
            });
        } else {
          this.events.emit({
            type: 'conversation.metadataChanged',
            workspaceId,
            conversationId: target.conversationId,
            ownerMemberId: null,
            occurredAt: new Date().toISOString(),
            tagsChanged: true,
          });
        }
      }
    }
    return changed;
  }
}
