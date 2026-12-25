import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type {
  CrmBlockedChat,
  CrmChatActionResult,
  CrmDeleteConversationRequest,
} from '@telegram-system/shared';
import { ResponseCacheService } from '../../../common/response-cache.service';
import { crmChatRollout } from '../../../config/deployment-config';
import { PrismaService } from '../../../prisma/prisma.service';
import { OperationsNotificationPublisherService } from '../../operations/notifications/operations-notification-publisher.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { lockCrmBlockedChats } from './telegram-crm-blocked-chats';
import { TelegramCrmChatAccess } from './telegram-crm-chat-access.service';
import { TelegramCrmEventHub } from './telegram-crm-event-hub.service';
import { TelegramCrmNotificationGroups } from './telegram-crm-notification-groups';

const send = 'adSales.crm.sendManualMessages';
const editOwn = 'adSales.crm.editOwn';
const editAny = 'adSales.crm.editAny';

/**
 * Removing a chat is local: Telegram keeps the correspondence, the CRM drops
 * it with everything derived and stops taking this chat in. Sales, the ad
 * client, payments and posts hang off the contact and stay.
 */
@Injectable()
export class TelegramCrmConversationDeletion {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: TelegramCrmChatAccess,
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly events: TelegramCrmEventHub,
    @Optional() private readonly cache?: ResponseCacheService,
    @Optional()
    private readonly notifications?: OperationsNotificationPublisherService,
  ) {}

  async execute(
    userId: string,
    conversationId: string,
    input: CrmDeleteConversationRequest,
  ): Promise<CrmChatActionResult> {
    if (!crmChatRollout().actions)
      throw new ForbiddenException('CHAT_ACTIONS_DISABLED');
    const confirmed = {
      operationId: input.operationId,
      conversationId,
      status: 'CONFIRMED',
      conversationState: 'IGNORED',
    } satisfies CrmChatActionResult;
    const found = await this.access
      .conversation(userId, conversationId, true)
      .catch(async (error: unknown) => {
        // A repeated request after the chat is gone gets the same answer.
        if (
          error instanceof NotFoundException &&
          (await this.removedEarlier(userId, conversationId))
        )
          return null;
        throw error;
      });
    if (!found) return confirmed;
    const { row } = found;
    const scope = { id: row.id, workspaceId: row.workspaceId };
    const recipients = await this.prisma.$transaction(async (tx) => {
      await lockCrmBlockedChats(tx, row.mtprotoAccountId, 'exclusive');
      const current = await tx.telegramCrmConversation.findFirst({
        where: scope,
        select: {
          contactId: true,
          contact: { select: { displayName: true, ownerMemberId: true } },
          peer: {
            select: {
              telegramUserId: true,
              username: true,
              firstName: true,
              lastName: true,
            },
          },
        },
      });
      if (!current) return null;
      const { peer } = current;
      const block = {
        workspaceId: row.workspaceId,
        conversationId: row.id,
        title:
          current.contact?.displayName ||
          [peer.firstName, peer.lastName].filter(Boolean).join(' ') ||
          (peer.username
            ? `@${peer.username}`
            : `Telegram ${peer.telegramUserId}`),
        username: peer.username,
        ownerMemberId: current.contact?.ownerMemberId ?? null,
        createdByUserId: userId,
      };
      await tx.telegramCrmBlockedChat.upsert({
        where: {
          mtprotoAccountId_telegramUserId: {
            mtprotoAccountId: row.mtprotoAccountId,
            telegramUserId: peer.telegramUserId,
          },
        },
        create: {
          ...block,
          mtprotoAccountId: row.mtprotoAccountId,
          telegramUserId: peer.telegramUserId,
        },
        update: { ...block, createdAt: new Date(), allowedAt: null },
      });
      const invalidated = await new TelegramCrmNotificationGroups().reconcile(
        tx,
        row.workspaceId,
        [
          {
            conversationId: row.id,
            contactId: current.contactId,
            unreadCount: 0,
          },
        ],
      );
      // Receipts keep request bodies of this chat; they go with it.
      await tx.telegramCrmChatOperation.deleteMany({
        where: {
          mtprotoAccountId: row.mtprotoAccountId,
          workspaceId: row.workspaceId,
          conversationId: row.id,
        },
      });
      // Messages, AI drafts, tags and folder memberships cascade.
      await tx.telegramCrmConversation.delete({ where: { id: row.id } });
      return invalidated;
    });
    if (recipients) {
      if (recipients.length)
        this.notifications?.invalidate(row.workspaceId, recipients);
      this.cache?.clearWorkspacePath(
        row.workspaceId,
        '/telegram-crm/conversations',
      );
      this.events.emit({
        type: 'conversation.metadataChanged',
        historyDeleted: true,
        workspaceId: row.workspaceId,
        conversationId: row.id,
        occurredAt: new Date().toISOString(),
        ownerMemberId: row.contact?.ownerMemberId ?? null,
        state: 'IGNORED',
      });
    }
    return confirmed;
  }

  async blocked(userId: string): Promise<CrmBlockedChat[]> {
    const access = await this.authorization.require(userId, send);
    const any = await this.authorization
      .requireOwnOrAny(userId, { assignedMemberId: null }, editOwn, editAny)
      .then(
        () => true,
        () => false,
      );
    const rows = await this.prisma.telegramCrmBlockedChat.findMany({
      where: {
        workspaceId: access.workspaceId,
        allowedAt: null,
        ...(any ? {} : { ownerMemberId: access.memberId }),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 500,
      select: {
        id: true,
        title: true,
        username: true,
        createdAt: true,
        account: { select: { label: true } },
      },
    });
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      username: row.username,
      accountName: row.account.label || null,
      removedAt: row.createdAt.toISOString(),
    }));
  }

  /** Sync takes the chat in again; messages sent before this moment stay out. */
  async allow(userId: string, id: string) {
    const access = await this.authorization.require(userId, send);
    const row = await this.prisma.telegramCrmBlockedChat.findFirst({
      where: { id, workspaceId: access.workspaceId, allowedAt: null },
      select: { id: true, ownerMemberId: true },
    });
    if (!row) throw new NotFoundException('CRM_BLOCKED_CHAT_NOT_FOUND');
    await this.authorization.requireOwnOrAny(
      userId,
      { assignedMemberId: row.ownerMemberId },
      editOwn,
      editAny,
    );
    await this.prisma.telegramCrmBlockedChat.updateMany({
      where: { id: row.id, allowedAt: null },
      data: { allowedAt: new Date() },
    });
    return { id: row.id };
  }

  private async removedEarlier(userId: string, conversationId: string) {
    const access = await this.authorization.require(userId, send);
    return Boolean(
      await this.prisma.telegramCrmBlockedChat.findFirst({
        where: { workspaceId: access.workspaceId, conversationId },
        select: { id: true },
      }),
    );
  }
}
