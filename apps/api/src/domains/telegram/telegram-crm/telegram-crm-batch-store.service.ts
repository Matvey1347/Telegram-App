import { repairCrmUnreadAfterRecovery } from './telegram-crm-unread-recovery';
import type { TelegramCrmChatActions } from '@api/telegram/shared/mtproto/telegram-crm-mtproto.types';
import { publishCrmPeerActivity } from './telegram-crm-peer-activity';
import { applyCrmTelegramScheduleUpdate } from './telegram-crm-telegram-schedule';
import { TelegramCrmEventHub } from './telegram-crm-event-hub.service';
import { TelegramCrmChatStore } from './telegram-crm-chat-store.service';
import {
  applyCrmLiveDeletions,
  reconcileCrmDeletionSnapshots,
} from './telegram-crm-chat-live-deletions';
import { Injectable, Optional } from '@nestjs/common';
import {
  Prisma,
  TelegramCrmMessageDirection,
  TelegramCrmReadState,
} from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import type {
  TelegramCrmMtprotoCheckpoint,
  TelegramCrmMtprotoDialog,
  TelegramCrmMtprotoDialogFolder,
  TelegramCrmMtprotoMessage,
  TelegramCrmMtprotoUpdate,
} from '@api/telegram/shared/mtproto/telegram-crm-mtproto.types';
import { guardCrmBlockedChats } from './telegram-crm-blocked-chats';
import { TelegramCrmDialogBatchWriter } from './telegram-crm-dialog-batch-writer.service';
import { TelegramCrmMessageBatchWriter } from './telegram-crm-message-batch-writer.service';

type BatchContext = {
  workspaceId: string;
  accountId: string;
  autoContact?: {
    ownerMemberId: string | null;
    createdByUserId: string | null;
    onlyNewConversations?: boolean;
  };
};
const serializeCheckpoint = (value: TelegramCrmMtprotoCheckpoint) =>
  JSON.stringify(value);

@Injectable()
export class TelegramCrmBatchStoreService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dialogs: TelegramCrmDialogBatchWriter,
    private readonly messages: TelegramCrmMessageBatchWriter,
    @Optional() private readonly chatStore?: TelegramCrmChatStore,
    @Optional() private readonly events?: TelegramCrmEventHub,
  ) {}

  importDialogs(
    context: BatchContext & {
      dialogs: TelegramCrmMtprotoDialog[];
      folders?: TelegramCrmMtprotoDialogFolder[];
      checkpoint?: TelegramCrmMtprotoCheckpoint;
      preserveUnread?: boolean;
    },
  ) {
    return this.dialogs.store({
      ...context,
      advanceCheckpoint: (tx, value) =>
        this.advanceCheckpoint(tx, context, value),
    });
  }

  repairUnreadAfterRecovery(account: { workspaceId: string; id: string }, actions: TelegramCrmChatActions, isCurrent: () => boolean) {
    return repairCrmUnreadAfterRecovery(this.prisma, this.messages, account, actions, isCurrent);
  }

  async applyUpdates(
    context: BatchContext & {
      updates: TelegramCrmMtprotoUpdate[];
      checkpoint?: TelegramCrmMtprotoCheckpoint;
    },
  ) {
    if (context.updates.some((update) => update.type === 'sync.gap')) {
      return { changed: 0, needsRecovery: true };
    }
    const activities = context.updates.filter((update) => update.type === 'peer.activity');
    const publishActivities = async () => {
      if (activities.length && this.events?.observed) {
        await publishCrmPeerActivity(this.prisma, this.events, context, activities).catch(() => undefined);
      }
    };
    if (activities.length && activities.length === context.updates.length && !context.checkpoint) {
      await publishActivities();
      return { changed: 0, needsRecovery: false };
    }
    context = { ...context, updates: context.updates.filter((update) => update.type !== 'peer.activity') };
    const result = await this.prisma.$transaction(async (tx) => {
      const updateUserId = (update: TelegramCrmMtprotoUpdate) =>
        update.type === 'message.new' || update.type === 'message.edited'
          ? update.message.telegramUserId
          : 'telegramUserId' in update
            ? update.telegramUserId
            : undefined;
      // Updates of a chat removed for good are dropped, not sent to recovery.
      const { blocked } = await guardCrmBlockedChats(
        tx,
        context,
        context.updates.flatMap((update) => updateUserId(update) ?? []),
      );
      if (blocked.size)
        context = {
          ...context,
          updates: context.updates.filter(
            (update) => !blocked.has(updateUserId(update) ?? ''),
          ),
        };
      const deleted = await applyCrmLiveDeletions(tx, context);
      const userIds = [
        ...new Set(
          context.updates.flatMap((update) => updateUserId(update) ?? []),
        ),
      ];
      const conversations = await tx.telegramCrmConversation.findMany({
        where: {
          workspaceId: context.workspaceId,
          mtprotoAccountId: context.accountId,
          peer: { telegramUserId: { in: userIds } },
        },
        select: {
          id: true,
          telegramCrmPeerId: true,
          contactId: true,
          unreadCount: true,
          lastInboundAt: true,
          lastOutboundAt: true,
          lastMessageAt: true,
          lastReadInboxTelegramMessageId: true,
          lastReadOutboxTelegramMessageId: true,
          peer: {
            select: {
              telegramUserId: true,
              username: true,
              firstName: true,
              lastName: true,
              photoUrl: true,
            },
          },
          contact: { select: { ownerMemberId: true } },
        },
      });
      const byUserId = new Map(
        conversations.map((conversation) => [
          conversation.peer.telegramUserId,
          conversation,
        ]),
      );
      const metadataUpdates = context.updates.filter(
        (update) => update.type === 'peer.metadata',
      );
      const metadataPeers = metadataUpdates.length
        ? await tx.telegramCrmPeer.findMany({
            where: {
              workspaceId: context.workspaceId,
              telegramUserId: {
                in: metadataUpdates.map((update) => update.telegramUserId),
              },
            },
            select: {
              id: true,
              telegramUserId: true,
              username: true,
              firstName: true,
              lastName: true,
              contactId: true,
              contact: { select: { ownerMemberId: true } },
            },
          })
        : [];
      const metadataByUserId = new Map(
        metadataPeers.map((peer) => [peer.telegramUserId, peer]),
      );
      const messageInputs = context.updates.flatMap((update) => {
        if (update.type !== 'message.new' && update.type !== 'message.edited') {
          return [];
        }
        const conversation = byUserId.get(update.message.telegramUserId);
        return conversation
          ? [
              {
                conversation,
                message: update.message,
                edited: update.type === 'message.edited',
              },
            ]
          : [];
      });
      const unresolved = context.updates.some(
        (update) =>
          (update.type === 'message.new' || update.type === 'message.edited') &&
          !byUserId.has(update.message.telegramUserId),
      );
      const stored = await this.messages.store(
        tx,
        context,
        messageInputs,
        'live',
      );
      await reconcileCrmDeletionSnapshots(tx, context.updates, deleted);
      const readEvents = [] as Array<{
        conversationId: string;
        peerId: string;
        contactId: string | null;
        ownerMemberId: string | null;
        unreadCount: number;
        unreadChanged: boolean;
        outboxReadThrough?: number;
        inbox: boolean;
      }>;
      const changedPeers = new Map<
        string,
        {
          id: string;
          contactId: string | null;
          ownerMemberId: string | null;
        }
      >();
      const scheduledContacts = new Map<string, string | null>();
      let unlinkedScheduleChanged = false;
      const appliedReadMarkers = new Map<string, number>();
      const appliedUnreadCounts = new Map<string, number>();
      for (const update of context.updates) {
        if (update.type === 'schedule.added' || update.type === 'schedule.removed') {
          const conversation = byUserId.get(update.telegramUserId);
          if (!conversation) continue;
          const changed = await applyCrmTelegramScheduleUpdate(tx, context, conversation, update);
          if (changed) {
            if (conversation.contactId) scheduledContacts.set(conversation.contactId, conversation.contact?.ownerMemberId ?? null);
            else unlinkedScheduleChanged = true;
          }
          continue;
        }
        if (update.type === 'peer.metadata') {
          const peer = metadataByUserId.get(update.telegramUserId);
          if (!peer) continue;
          const data = {
            ...(update.username !== undefined &&
            update.username !== peer.username
              ? { username: update.username }
              : {}),
            ...(update.firstName !== undefined &&
            update.firstName !== peer.firstName
              ? { firstName: update.firstName }
              : {}),
            ...(update.lastName !== undefined &&
            update.lastName !== peer.lastName
              ? { lastName: update.lastName }
              : {}),
          };
          if (Object.keys(data).length) {
            await tx.telegramCrmPeer.update({
              where: { id: peer.id },
              data,
            });
            changedPeers.set(peer.id, {
              id: peer.id,
              contactId: peer.contactId,
              ownerMemberId: peer.contact?.ownerMemberId ?? null,
            });
          }
        }
        if (
          update.type !== 'history.inboxRead' &&
          update.type !== 'history.outboxRead'
        ) {
          continue;
        }
        const conversation = byUserId.get(update.telegramUserId);
        if (!conversation) continue;
        const inbox = update.type === 'history.inboxRead';
        const readKey = `${conversation.id}:${update.type}`;
        const previous = appliedReadMarkers.get(readKey) ?? (inbox
          ? conversation.lastReadInboxTelegramMessageId
          : conversation.lastReadOutboxTelegramMessageId);
        const previousUnreadCount = appliedUnreadCounts.get(conversation.id) ?? conversation.unreadCount;
        const unreadCount = inbox
          ? Math.max(0, update.stillUnreadCount ?? 0)
          : previousUnreadCount;
        if (
          previous != null &&
          (previous > update.maxTelegramMessageId ||
            (previous === update.maxTelegramMessageId && (!inbox || unreadCount === previousUnreadCount)))
        ) {
          continue;
        }
        await tx.telegramCrmConversation.update({
          where: { id: conversation.id },
          data: inbox
            ? {
                lastReadInboxTelegramMessageId: update.maxTelegramMessageId,
                lastReadTelegramMessageId: String(update.maxTelegramMessageId),
                lastReadAt: new Date(),
                unreadCount,
                readState:
                  unreadCount > 0
                    ? TelegramCrmReadState.UNREAD
                    : TelegramCrmReadState.READ,
              }
            : { lastReadOutboxTelegramMessageId: update.maxTelegramMessageId },
        });
        await tx.telegramCrmMessage.updateMany({
          where: {
            conversationId: conversation.id,
            direction: inbox
              ? TelegramCrmMessageDirection.INBOUND
              : TelegramCrmMessageDirection.OUTBOUND,
            telegramMessageIdNumeric: { lte: update.maxTelegramMessageId },
            readState: { not: TelegramCrmReadState.READ },
          },
          data: { readState: TelegramCrmReadState.READ },
        });
        readEvents.push({
          conversationId: conversation.id,
          peerId: conversation.telegramCrmPeerId,
          contactId: conversation.contactId,
          ownerMemberId: conversation.contact?.ownerMemberId ?? null,
          unreadCount,
          unreadChanged: inbox && unreadCount !== previousUnreadCount,
          ...(!inbox ? { outboxReadThrough: update.maxTelegramMessageId } : {}),
          inbox,
        });
        appliedReadMarkers.set(readKey, update.maxTelegramMessageId);
        if (inbox) appliedUnreadCounts.set(conversation.id, unreadCount);
      }
      if (
        stored.inputs.some(
          (input) => !input.edited && input.message.direction === 'INBOUND',
        )
      ) {
        const currentUnread = await tx.telegramCrmConversation.findMany({
          where: {
            workspaceId: context.workspaceId,
            mtprotoAccountId: context.accountId,
            id: {
              in: [
                ...new Set(stored.inputs.map((input) => input.conversation.id)),
              ],
            },
          },
          select: { id: true, unreadCount: true },
        });
        const unreadCountById = new Map(
          currentUnread.map(({ id, unreadCount }) => [id, unreadCount]),
        );
        for (const input of stored.inputs) {
          input.conversation.unreadCountOverride = unreadCountById.get(
            input.conversation.id,
          );
        }
      }
      if (!unresolved) {
        await this.advanceCheckpoint(tx, context, context.checkpoint);
      }
      const readNotificationStates = readEvents
        .filter((event) => event.inbox)
        .map((event) => ({
          conversationId: event.conversationId,
          contactId: event.contactId,
          unreadCount: event.unreadCount,
        }));
      const invalidatedNotificationMemberIds =
        await this.messages.reconcileIncomingNotificationGroups(
          tx,
          context.workspaceId,
          readNotificationStates,
        );
      return {
        stored,
        deleted,
        readEvents,
        changedPeers: [...changedPeers.values()],
        scheduledContacts,
        unlinkedScheduleChanged,
        unresolved,
        invalidatedNotificationMemberIds,
      };
    }, { timeout: 60_000 });
    if (result.scheduledContacts.size) {
      this.messages.invalidateContactReadCache(context.workspaceId);
      for (const [contactId, ownerMemberId] of result.scheduledContacts) {
        this.events?.emit({ type: 'contact.updated', workspaceId: context.workspaceId,
          contactId, ownerMemberId, occurredAt: new Date().toISOString(), salesScheduleChanged: true });
      }
    }
    if (result.unlinkedScheduleChanged) this.events?.emit({ type: "folders.updated", workspaceId: context.workspaceId,
      ownerMemberId: null, occurredAt: new Date().toISOString() });
    for (const deletion of result.deleted)
      this.chatStore?.publishDeletion(deletion.conversation, deletion.result);
    this.messages.emitAfterCommit(context.workspaceId, result.stored, 'live');
    this.messages.emitReadsAfterCommit(context.workspaceId, result.readEvents);
    this.messages.emitPeerMetadataAfterCommit(
      context.workspaceId,
      result.changedPeers,
    );
    this.messages.emitNotificationInvalidationsAfterCommit(
      context.workspaceId,
      result.invalidatedNotificationMemberIds,
    );
    await publishActivities();
    return {
      changed:
        result.stored.created.length +
        result.stored.edited +
        result.readEvents.length,
      needsRecovery: result.unresolved,
    };
  }

  async importHistory(
    input: BatchContext & {
      conversation: { id: string; contactId: string | null };
      messages: TelegramCrmMtprotoMessage[];
      nextBeforeTelegramMessageId: number | null;
      exhausted: boolean;
      preserveHistoryCursor?: boolean;
    },
  ) {
    const result = await this.prisma.$transaction(async (tx) => {
      const stored = await this.messages.store(
        tx,
        input,
        input.messages.map((message) => ({
          conversation: input.conversation,
          message,
        })),
        'history',
      );
      if (input.preserveHistoryCursor) return stored;
      const conversation = await tx.telegramCrmConversation.findUnique({
        where: { id: input.conversation.id },
        select: {
          historyCursorTelegramMessageId: true,
          historyExhausted: true,
        },
      });
      const cursorAdvanced =
        input.nextBeforeTelegramMessageId != null &&
        (conversation?.historyCursorTelegramMessageId == null ||
          input.nextBeforeTelegramMessageId <
            conversation.historyCursorTelegramMessageId);
      // The chat may have been removed while this page was being fetched.
      if (
        conversation &&
        (cursorAdvanced || conversation.historyExhausted !== input.exhausted)
      ) {
        await tx.telegramCrmConversation.update({
          where: { id: input.conversation.id },
          data: {
            ...(cursorAdvanced
              ? {
                  historyCursorTelegramMessageId:
                    input.nextBeforeTelegramMessageId,
                }
              : {}),
            historyExhausted: input.exhausted,
          },
        });
      }
      return stored;
    }, { timeout: 60_000 });
    this.messages.emitAfterCommit(input.workspaceId, result, 'history');
    return { imported: result.created.length, edited: result.edited };
  }

  async importHistoryBatch(
    input: BatchContext & {
      histories: Array<{
        conversation: { id: string; contactId: string | null };
        messages: TelegramCrmMtprotoMessage[];
        nextBeforeTelegramMessageId: number | null;
        exhausted: boolean;
      }>;
    },
  ) {
    if (!input.histories.length) return { imported: 0, edited: 0 };
    const stored = await this.prisma.$transaction(
      async (tx) => {
        const result = await this.messages.store(
          tx,
          input,
          input.histories.flatMap((history) =>
            history.messages.map((message) => ({
              conversation: history.conversation,
              message,
            })),
          ),
          'history',
        );
        await tx.$executeRaw(Prisma.sql`
        UPDATE "TelegramCrmConversation" AS conversation
        SET
          "historyCursorTelegramMessageId" = incoming."cursor",
          "historyExhausted" = incoming."exhausted",
          "updatedAt" = NOW()
        FROM (
          VALUES ${Prisma.join(
            input.histories.map(
              (history) => Prisma.sql`(
                CAST(${history.conversation.id} AS TEXT),
                CAST(${history.nextBeforeTelegramMessageId} AS BIGINT),
                CAST(${history.exhausted} AS BOOLEAN)
              )`,
            ),
          )}
        ) AS incoming("conversationId", "cursor", "exhausted")
        WHERE conversation."id" = incoming."conversationId"
          AND conversation."workspaceId" = ${input.workspaceId}
          AND conversation."mtprotoAccountId" = ${input.accountId}
        `);
        return result;
      },
      { timeout: 30_000 },
    );
    this.messages.emitAfterCommit(input.workspaceId, stored, 'history');
    return { imported: stored.created.length, edited: stored.edited };
  }

  private async advanceCheckpoint(
    tx: Prisma.TransactionClient,
    context: BatchContext,
    value?: TelegramCrmMtprotoCheckpoint,
  ) {
    if (!value) return;
    const serialized = serializeCheckpoint(value);
    const existing = await tx.telegramCrmAccountSyncState.findUnique({
      where: { mtprotoAccountId: context.accountId },
      select: {
        incrementalCheckpoint: true,
        recoveryCheckpoint: true,
        status: true,
        lastErrorCode: true,
        lastErrorMessage: true,
      },
    });
    if (
      existing?.incrementalCheckpoint === serialized &&
      existing.recoveryCheckpoint == null &&
      existing.status === 'IDLE' &&
      existing.lastErrorCode == null &&
      existing.lastErrorMessage == null
    ) {
      return;
    }
    await tx.telegramCrmAccountSyncState.upsert({
      where: { mtprotoAccountId: context.accountId },
      create: {
        mtprotoAccountId: context.accountId,
        workspaceId: context.workspaceId,
        incrementalCheckpoint: serialized,
        status: 'IDLE',
        lastMeaningfulSyncAt: new Date(),
      },
      update: {
        incrementalCheckpoint: serialized,
        recoveryCheckpoint: null,
        status: 'IDLE',
        lastErrorCode: null,
        lastErrorMessage: null,
        lastMeaningfulSyncAt: new Date(),
      },
    });
  }
}
