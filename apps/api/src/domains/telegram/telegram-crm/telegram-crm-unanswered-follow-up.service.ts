import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { CRM_NO_REPLY_DELAY_MS, deriveCrmBoardStatus, type CrmUnansweredRecipientsPage } from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';

const PAGE_SIZE = 25;
const activeScheduledConversation = { scheduledTelegramMessageIds: { isEmpty: false } } satisfies Prisma.TelegramCrmConversationWhereInput;

@Injectable()
export class TelegramCrmUnansweredFollowUpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}

  async list(userId: string, expectedWorkspaceId: string, cursor?: string): Promise<CrmUnansweredRecipientsPage> {
    if (cursor && !/^[a-z0-9_-]{1,100}$/i.test(cursor)) throw new BadRequestException('Invalid contact cursor');
    const { workspaceId } = await this.authorization.require(userId, 'adSales.crm.sendManualMessages');
    if (workspaceId !== expectedWorkspaceId) throw new ForbiddenException('CRM_WORKSPACE_CHANGED');
    const scope = await this.authorization.scope(userId, 'adSales.crm.viewOwn', 'adSales.crm.viewAny');
    const cutoff = new Date(Date.now() - CRM_NO_REPLY_DELAY_MS);
    const rows = await this.prisma.telegramAdvertiser.findMany({
      where: {
        workspaceId, archivedAt: null, manualSalesStatus: 'INTERESTED',
        ...('assignedMemberId' in scope ? { ownerMemberId: scope.assignedMemberId } : {}),
        ...(cursor ? { id: { gt: cursor } } : {}),
        lastOutboundAt: { lte: cutoff },
        AND: [
          { OR: [{ salesStatusChangedAt: null }, { salesStatusChangedAt: { lte: cutoff } }] },
          { OR: [{ lastInboundAt: null }, { lastInboundAt: { lt: this.prisma.telegramAdvertiser.fields.lastOutboundAt } }] },
        ],
        crmConversations: { none: activeScheduledConversation },
      },
      select: {
        id: true, displayName: true, lastOutboundAt: true,
        crmConversations: {
          where: { state: 'ACTIVE', lastOutboundAt: { not: null },
            mtprotoAccount: { crmSendEnabled: true, isActive: true, status: 'connected' } },
          orderBy: [{ lastOutboundAt: 'desc' }, { id: 'asc' }],
          take: 1,
          select: { id: true, lastOutboundAt: true },
        },
      },
      orderBy: { id: 'asc' },
      take: PAGE_SIZE + 1,
    });
    const page = rows.slice(0, PAGE_SIZE);
    return {
      nextCursor: rows.length > PAGE_SIZE ? page.at(-1)!.id : null,
      items: page.flatMap((contact) => {
        const conversation = contact.crmConversations[0];
        return conversation && contact.lastOutboundAt &&
          conversation.lastOutboundAt?.getTime() === contact.lastOutboundAt.getTime()
          ? [{ conversationId: conversation.id, waterline: contact.lastOutboundAt.toISOString(), title: contact.displayName }]
          : [];
      }),
    };
  }
}

export async function assertCrmFollowUpEligible(
  prisma: PrismaService,
  workspaceId: string,
  conversationId: string,
  contactId: string | null,
  waterline: string,
) {
  if (!contactId) throw new ConflictException('CRM_FOLLOW_UP_NO_LONGER_ELIGIBLE');
  const contact = await prisma.telegramAdvertiser.findFirst({
    where: { workspaceId, id: contactId, archivedAt: null, crmConversations: {
      some: { id: conversationId, state: 'ACTIVE', lastOutboundAt: new Date(waterline) },
      none: activeScheduledConversation,
    } },
    select: { manualSalesStatus: true, salesStatusChangedAt: true, lastInboundAt: true, lastOutboundAt: true },
  });
  if (!contact || contact.manualSalesStatus !== 'INTERESTED' || contact.lastOutboundAt?.getTime() !== Date.parse(waterline) || deriveCrmBoardStatus({
    manualSalesStatus: contact.manualSalesStatus,
    salesStatusChangedAt: contact.salesStatusChangedAt?.toISOString(),
    lastInboundAt: contact.lastInboundAt?.toISOString() ?? null,
    lastOutboundAt: contact.lastOutboundAt.toISOString(),
  }) !== 'NO_REPLY') {
    throw new ConflictException('CRM_FOLLOW_UP_NO_LONGER_ELIGIBLE');
  }
}
