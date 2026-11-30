import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma, type TelegramCrmChatOperation } from '@prisma/client';
import type {
  CrmChatActionResult,
  CrmDeleteConversationRequest,
} from '@telegram-system/shared';
import { ResponseCacheService } from '../../../common/response-cache.service';
import { crmChatRollout } from '../../../config/deployment-config';
import { PrismaService } from '../../../prisma/prisma.service';
import { OperationsNotificationPublisherService } from '../../operations/notifications/operations-notification-publisher.service';
import {
  TelegramCrmChatAccess,
  type ChatConversation,
} from './telegram-crm-chat-access.service';
import { TelegramCrmChatOperations } from './telegram-crm-chat-operations.service';
import {
  chatOperationFingerprint,
  TelegramCrmChatReceipts,
} from './telegram-crm-chat-receipts.service';
import { TelegramCrmEventHub } from './telegram-crm-event-hub.service';
import { TelegramCrmNotificationGroups } from './telegram-crm-notification-groups';

const kind = 'DELETE_CONVERSATION';
type DeletionCheckpoint = {
  operationId: string;
  revoke: boolean;
  through?: number;
  telegramConfirmed?: boolean;
};

@Injectable()
export class TelegramCrmConversationDeletion {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: TelegramCrmChatAccess,
    private readonly receipts: TelegramCrmChatReceipts,
    private readonly operations: TelegramCrmChatOperations,
    private readonly events: TelegramCrmEventHub,
    @Optional() private readonly cache?: ResponseCacheService,
    @Optional()
    private readonly notifications?: OperationsNotificationPublisherService,
  ) {}

  async execute(
    userId: string,
    conversationId: string,
    input: CrmDeleteConversationRequest,
  ) {
    if (!crmChatRollout().actions)
      throw new ForbiddenException('CHAT_ACTIONS_DISABLED');
    const { row } = await this.access.conversation(
      userId,
      conversationId,
      true,
    );
    const request = {
      operationId: input.operationId,
      revoke: input.revoke === true,
    };
    const targetMessageId = `history:${conversationId}`;
    const claim = await this.receipts
      .claim({
        workspaceId: row.workspaceId,
        actorUserId: userId,
        operationId: input.operationId,
        conversationId,
        mtprotoAccountId: row.mtprotoAccountId,
        targetMessageId,
        kind,
        request,
        fingerprint: chatOperationFingerprint({
          userId,
          conversationId,
          request,
          kind,
        }),
      })
      .catch(async (error: unknown) => {
        if (
          !(error instanceof ConflictException) ||
          error.message !== 'CHAT_MESSAGE_OPERATION_PENDING'
        )
          throw error;
        const pending = await this.prisma.telegramCrmChatOperation.findFirst({
          where: {
            workspaceId: row.workspaceId,
            mtprotoAccountId: row.mtprotoAccountId,
            conversationId,
            actorUserId: userId,
            targetMessageId,
            kind,
            status: 'UNKNOWN',
          },
        });
        if (!pending) throw error;
        return { receipt: pending, fresh: false };
      });
    if (!claim.fresh) return this.receipts.response(claim.receipt);
    let remoteMayHaveChanged = false;
    let remoteConfirmed = false;
    try {
      return await this.access.withHandle(
        userId,
        conversationId,
        true,
        false,
        async (handle, current, peer) => {
          const actions = handle.chatActions;
          if (
            !actions?.deleteHistory ||
            !actions.getReadStates ||
            !actions.hasHistoryThrough
          )
            throw new ConflictException('CHAT_ACTIONS_UNAVAILABLE');
          const latest = await this.prisma.telegramCrmMessage.aggregate({
            where: { workspaceId: current.workspaceId, conversationId },
            _max: { telegramMessageIdNumeric: true },
          });
          const dialog = (await actions.getReadStates([peer])).get(
            peer.telegramUserId,
          );
          if (!dialog?.topMessageId && request.revoke)
            throw new ConflictException('CHAT_HISTORY_REVOKE_UNVERIFIABLE');
          if (
            !dialog?.topMessageId &&
            (await actions.hasHistoryThrough(peer, 2147483647))
          )
            throw new ConflictException('CHAT_HISTORY_BOUNDARY_UNAVAILABLE');
          const through = Math.max(
            dialog?.topMessageId ?? 0,
            latest._max.telegramMessageIdNumeric ?? 0,
          );
          await this.checkpoint(claim.receipt, { ...request, through });
          if (dialog?.topMessageId) {
            remoteMayHaveChanged = true;
            await actions.deleteHistory(peer, through, request.revoke);
          }
          remoteConfirmed = true;
          await this.checkpoint(claim.receipt, {
            ...request,
            through,
            telegramConfirmed: true,
          });
          return this.finalize(claim.receipt, current, through);
        },
      );
    } catch (error) {
      if (!remoteMayHaveChanged && !remoteConfirmed) {
        return this.operations.failed(
          claim.receipt,
          new ConflictException('CHAT_HISTORY_DELETION_NOT_STARTED', {
            cause: error,
          }),
        );
      }
      const code = (error as { code?: number })?.code;
      if (
        !remoteConfirmed &&
        (error instanceof BadRequestException ||
          (typeof code === 'number' && code >= 400 && code < 500))
      ) {
        return this.operations.failed(claim.receipt, error);
      }
      // Preserve the original UNKNOWN claim. A concurrent status read may already have finalized it.
      return {
        operationId: input.operationId,
        conversationId,
        status: 'UNKNOWN',
      } satisfies CrmChatActionResult;
    }
  }

  async status(userId: string, conversationId: string, operationId: string) {
    const { row } = await this.access.conversation(
      userId,
      conversationId,
      true,
    );
    const receipt = await this.receipts.find(row.workspaceId, operationId);
    if (
      !receipt ||
      receipt.kind !== kind ||
      receipt.conversationId !== conversationId ||
      receipt.actorUserId !== userId
    )
      throw new NotFoundException('CHAT_OPERATION_NOT_FOUND');
    const request = receipt.request as DeletionCheckpoint;
    const through = request.through;
    if (receipt.status !== 'UNKNOWN' || through === undefined)
      return this.receipts.response(receipt);
    if (request.telegramConfirmed) return this.finalize(receipt, row, through);
    if (!request.revoke) {
      return this.access.withHandle(
        userId,
        conversationId,
        false,
        false,
        async (handle, current, peer) => {
          const check = handle.chatActions?.hasHistoryThrough;
          if (!check || (await check.call(handle.chatActions, peer, through)))
            return this.receipts.response(receipt);
          return this.finalize(receipt, current, through);
        },
      );
    }
    return this.receipts.response(receipt);
  }

  private checkpoint(
    receipt: TelegramCrmChatOperation,
    request: DeletionCheckpoint,
  ) {
    return this.prisma.telegramCrmChatOperation.update({
      where: { id: receipt.id },
      data: { request },
    });
  }

  private async finalize(
    receipt: TelegramCrmChatOperation,
    conversation: ChatConversation,
    through: number,
  ) {
    const scope = {
      id: conversation.id,
      workspaceId: conversation.workspaceId,
      mtprotoAccountId: conversation.mtprotoAccountId,
    };
    const result = await this.prisma.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<
        Array<{ through: number | null }>
      >(Prisma.sql`
        SELECT "historyDeletedThroughMessageId" AS through FROM "TelegramCrmConversation"
        WHERE id=${scope.id} AND "workspaceId"=${scope.workspaceId} AND "mtprotoAccountId"=${scope.mtprotoAccountId} FOR UPDATE
      `);
      if (!locked) throw new NotFoundException('CRM_CONVERSATION_NOT_FOUND');
      // A status check and the original request can race to finalize the same receipt.
      const saved = await tx.telegramCrmChatOperation.findUniqueOrThrow({
        where: { id: receipt.id },
      });
      if (saved.status === 'CONFIRMED')
        return { response: saved.result as CrmChatActionResult };
      const messages = {
        workspaceId: scope.workspaceId,
        conversationId: scope.id,
        mtprotoAccountId: scope.mtprotoAccountId,
      };
      const covered = {
        ...messages,
        OR: [
          { telegramMessageIdNumeric: { lte: through } },
          {
            telegramMessageIdNumeric: null,
            createdAt: { lt: receipt.createdAt },
          },
        ],
      };
      await tx.telegramCrmMessage.deleteMany({
        where: { ...covered, clientIdempotencyKey: null },
      });
      // Keep only body-free proof for old outgoing idempotency keys.
      await tx.$executeRaw(Prisma.sql`
        UPDATE "TelegramCrmMessage" SET "deletedAt"=NOW(), text=NULL, "hiddenByHistoryDeletion"=true,
          "contentMetadata"=jsonb_strip_nulls(jsonb_build_object(
            'aiDraftId', "contentMetadata"->'aiDraftId', 'aiDraftRevision', "contentMetadata"->'aiDraftRevision',
            'manualRequestHash', "contentMetadata"->'manualRequestHash',
            'requestReplyToMessageId', "contentMetadata"->'requestReplyToMessageId'))
        WHERE "workspaceId"=${scope.workspaceId} AND "conversationId"=${scope.id} AND "mtprotoAccountId"=${scope.mtprotoAccountId}
          AND ("telegramMessageIdNumeric" <= ${through} OR ("telegramMessageIdNumeric" IS NULL AND "createdAt" < ${receipt.createdAt}))
          AND "clientIdempotencyKey" IS NOT NULL AND NOT "hiddenByHistoryDeletion"
      `);
      const remaining = {
        ...messages,
        telegramMessageIdNumeric: {
          gt: Math.max(through, locked.through ?? 0),
        },
        deletedAt: null,
      };
      const [counts, unread] = await Promise.all([
        tx.telegramCrmMessage.groupBy({
          by: ['direction'],
          where: remaining,
          _count: { _all: true },
          _max: { sentAt: true },
        }),
        tx.telegramCrmMessage.count({
          where: { ...remaining, direction: 'INBOUND', readState: 'UNREAD' },
        }),
      ]);
      const inbound = counts.find((row) => row.direction === 'INBOUND');
      const outbound = counts.find((row) => row.direction === 'OUTBOUND');
      const lastInboundAt = inbound?._max.sentAt ?? null;
      const lastOutboundAt = outbound?._max.sentAt ?? null;
      const lastMessageAt =
        lastInboundAt && (!lastOutboundAt || lastInboundAt > lastOutboundAt)
          ? lastInboundAt
          : lastOutboundAt;
      const row = await tx.telegramCrmConversation.update({
        where: scope,
        data: {
          ...(!lastMessageAt ? { state: 'IGNORED' } : {}),
          historyDeletedThroughMessageId: Math.max(
            through,
            locked.through ?? 0,
          ),
          historyCursorTelegramMessageId: null,
          historyExhausted: false,
          lastInboundAt,
          lastOutboundAt,
          lastMessageAt,
          inboundMessageCount: inbound?._count._all ?? 0,
          outboundMessageCount: outbound?._count._all ?? 0,
          ...(!lastMessageAt
            ? {
                unreadSnapshotTopMessageId: through,
                lastReadInboxTelegramMessageId: through,
              }
            : {}),
          unreadCount: unread,
          readState: unread ? 'UNREAD' : 'READ',
        },
        select: { state: true },
      });
      const recipients = await new TelegramCrmNotificationGroups().reconcile(
        tx,
        scope.workspaceId,
        [
          {
            conversationId: scope.id,
            contactId: conversation.contactId,
            unreadCount: 0,
          },
        ],
      );
      const response = {
        operationId: receipt.operationId,
        conversationId: scope.id,
        status: 'CONFIRMED',
        conversationState: row.state,
      } satisfies CrmChatActionResult;
      await tx.telegramCrmChatOperation.update({
        where: { id: receipt.id },
        data: { status: 'CONFIRMED', result: response },
      });
      return { response, recipients };
    });
    if (result.recipients) {
      if (result.recipients.length)
        this.notifications?.invalidate(scope.workspaceId, result.recipients);
      this.cache?.clearWorkspacePath(
        scope.workspaceId,
        '/telegram-crm/conversations',
      );
      this.events.emit({
        type: 'conversation.metadataChanged',
        historyDeleted: true,
        workspaceId: scope.workspaceId,
        conversationId: scope.id,
        occurredAt: new Date().toISOString(),
        ownerMemberId: conversation.contact?.ownerMemberId ?? null,
        state: result.response.conversationState,
      });
    }
    return result.response;
  }
}
