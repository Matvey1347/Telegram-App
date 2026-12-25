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
const view = 'adSales.crm.view';
const viewOwn = 'adSales.crm.viewOwn';
const viewAny = 'adSales.crm.viewAny';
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
    const access = await this.requireList(userId);
    const rows = await this.prisma.telegramCrmBlockedChat.findMany({
      where: { workspaceId: access.workspaceId, allowedAt: null },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        telegramUserId: true,
        title: true,
        username: true,
        createdAt: true,
        account: { select: { label: true } },
      },
    });
    const owners = await this.currentOwners(
      access.workspaceId,
      rows.map((row) => row.telegramUserId),
    );
    const visible = await Promise.all(
      rows.map((row) =>
        this.requireClientAccess(userId, owners.get(row.telegramUserId)).then(
          () => true,
          (error: unknown) => {
            if (error instanceof ForbiddenException) return false;
            throw error;
          },
        ),
      ),
    );
    return rows
      .filter((_, index) => visible[index])
      .map((row) => ({
        id: row.id,
        title: row.title,
        username: row.username,
        accountName: row.account.label || null,
        removedAt: row.createdAt.toISOString(),
      }));
  }

  /** Sync takes the chat in again; messages sent before this moment stay out. */
  async allow(userId: string, id: string) {
    const access = await this.requireList(userId);
    const row = await this.prisma.telegramCrmBlockedChat.findFirst({
      where: { id, workspaceId: access.workspaceId, allowedAt: null },
      select: { id: true, telegramUserId: true },
    });
    if (!row) throw new NotFoundException('CRM_BLOCKED_CHAT_NOT_FOUND');
    const owners = await this.currentOwners(access.workspaceId, [
      row.telegramUserId,
    ]);
    await this.requireClientAccess(userId, owners.get(row.telegramUserId));
    await this.prisma.telegramCrmBlockedChat.updateMany({
      where: { id: row.id, allowedAt: null },
      data: { allowedAt: new Date() },
    });
    return { id: row.id };
  }

  private async requireList(userId: string) {
    await this.authorization.require(userId, view);
    return this.authorization.require(userId, send);
  }

  /** The same view and edit rules as on the chat, by the client's owner today. */
  private async requireClientAccess(
    userId: string,
    ownerMemberId: string | null | undefined,
  ) {
    const owner = { assignedMemberId: ownerMemberId ?? null };
    await this.authorization.requireOwnOrAny(userId, owner, viewOwn, viewAny);
    await this.authorization.requireOwnOrAny(userId, owner, editOwn, editAny);
  }

  private async currentOwners(workspaceId: string, telegramUserIds: string[]) {
    const peers = await this.prisma.telegramCrmPeer.findMany({
      where: { workspaceId, telegramUserId: { in: telegramUserIds } },
      select: {
        telegramUserId: true,
        contact: { select: { ownerMemberId: true } },
      },
    });
    return new Map(
      peers.map((peer) => [
        peer.telegramUserId,
        peer.contact?.ownerMemberId ?? null,
      ]),
    );
  }

  private async removedEarlier(userId: string, conversationId: string) {
    const access = await this.requireList(userId);
    return Boolean(
      await this.prisma.telegramCrmBlockedChat.findFirst({
        where: { workspaceId: access.workspaceId, conversationId },
        select: { id: true },
      }),
    );
  }
}
