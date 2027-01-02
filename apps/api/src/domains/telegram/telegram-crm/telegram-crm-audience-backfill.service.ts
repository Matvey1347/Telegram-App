import { Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramCrmAudienceAssignmentService } from './telegram-crm-audience-assignment.service';
import { TelegramCrmAudienceReconcileService } from './telegram-crm-audience-reconcile.service';
import {
  mayContainAudienceOffer,
  wakeAudienceMessages,
} from './telegram-crm-audience-message-wake';

type Cursor = { sentAt: Date; id: string };

/** Processes one bounded page. Callers persist the returned cursor between pages. */
@Injectable()
export class TelegramCrmAudienceBackfillService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assignment: TelegramCrmAudienceAssignmentService,
    @Optional()
    private readonly reconcile?: TelegramCrmAudienceReconcileService,
  ) {}

  async reconcilePage(
    workspaceId: string,
    cursor: string,
    renew?: () => Promise<void>,
  ) {
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT DISTINCT a."conversationId" AS id
      FROM "TelegramCrmConversationTagAssignment" a
      JOIN "TelegramCrmConversation" c ON c.id = a."conversationId" AND c."workspaceId" = a."workspaceId"
      JOIN "TelegramAdvertiserTag" t ON t.id = a."tagId" AND t."workspaceId" = a."workspaceId"
      WHERE a."workspaceId" = ${workspaceId} AND a."conversationId" > ${cursor} AND c."contactId" IS NOT NULL
        AND (t."audienceKey" IN ('внут', 'внеш') OR (t."audienceKey" IS NULL AND t."systemKey" IS NULL AND lower(t.name) IN ('внут', 'внеш')))
      ORDER BY a."conversationId" LIMIT 50
    `);
    const reconcile =
      this.reconcile ?? new TelegramCrmAudienceReconcileService(this.prisma);
    for (const row of rows) {
      await renew?.();
      try {
        await reconcile.process(workspaceId, row.id, true);
      } catch {
        await this.prisma.telegramCrmConversation.updateMany({
          where: { id: row.id, workspaceId, contactId: { not: null } },
          data: {
            audienceReconcilePending: true,
            audienceReconcileRetryAt: new Date(Date.now() + 300_000),
          },
        });
        wakeAudienceMessages();
      }
    }
    return {
      scanned: rows.length,
      next: rows.length === 50 ? rows[49].id : null,
    };
  }

  async page(
    workspaceId: string,
    before?: Cursor,
    startedAt?: Date,
    renew?: () => Promise<void>,
  ) {
    const messages = await this.prisma.$queryRaw<
      Array<{ id: string; sentAt: Date; text: string }>
    >(Prisma.sql`
      SELECT "id", "sentAt", "text" FROM "TelegramCrmMessage"
      WHERE "workspaceId" = ${workspaceId} AND "direction" = 'OUTBOUND'
        AND "deletedAt" IS NULL AND NOT "hiddenByHistoryDeletion" AND "text" IS NOT NULL
        ${startedAt ? Prisma.sql`AND "createdAt" <= ${startedAt}` : Prisma.empty}
        ${before ? Prisma.sql`AND ("sentAt", "id") < (${before.sentAt}, ${before.id})` : Prisma.empty}
      ORDER BY "sentAt" DESC, "id" DESC LIMIT 50
    `);
    let changed = 0;
    let currentCpm = 0;
    let approximateViews = 0;
    let deferred = 0;
    for (const message of messages) {
      await renew?.();
      if (!mayContainAudienceOffer(message.text)) continue;
      try {
        const result = await this.assignment.processDetailed(
          workspaceId,
          message.id,
        );
        if (result.changed) changed++;
        if (result.currentCpm) currentCpm++;
        if (result.approximateViews) approximateViews++;
      } catch {
        await this.prisma.telegramCrmMessage.updateMany({
          where: {
            id: message.id,
            workspaceId,
            text: message.text,
            sentAt: message.sentAt,
            audiencePending: false,
          },
          data: {
            audiencePending: true,
            audienceRetryAt: new Date(Date.now() + 300_000),
          },
        });
        deferred++;
        wakeAudienceMessages();
      }
    }
    return {
      scanned: messages.length,
      changed,
      currentCpm,
      approximateViews,
      deferred,
      next:
        messages.length === 50
          ? { id: messages[49].id, sentAt: messages[49].sentAt }
          : null,
    };
  }
}
