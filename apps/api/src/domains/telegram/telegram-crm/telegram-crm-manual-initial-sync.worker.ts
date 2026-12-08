import { readInitialDialogEvidence } from './telegram-crm-initial-read-evidence';
import { ConflictException, Injectable } from '@nestjs/common';
import type { Prisma, TelegramCrmInitialSyncTarget } from '@prisma/client';
import type {
  TelegramCrmMtprotoHandle,
  TelegramCrmMtprotoHistoryPage,
} from '@api/telegram/shared/mtproto/telegram-crm-mtproto.types';
import { getTelegramFloodWaitSeconds } from '@api/telegram/shared/mtproto/telegram-session-errors';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramCrmRuntimeManager } from './telegram-crm-runtime-manager.service';
import { TelegramCrmBatchStoreService } from './telegram-crm-batch-store.service';
import type { CrmScheduleSyncClaim } from './telegram-crm-schedule-sync-operation.store';

type AssertClaim = (tx: Prisma.TransactionClient) => Promise<Date>;
const pageSize = 20;
const historyPageSize = 51;
const maximumDialogs = 10000;
const maximumOperationDialogs = 100000;
const historySelect = {
  id: true,
  contactId: true,
  telegramAccessHash: true,
  historyCursorTelegramMessageId: true,
  historyExhausted: true,
  peer: { select: { telegramUserId: true } },
} satisfies Prisma.TelegramCrmConversationSelect;
type HistoryConversation = Prisma.TelegramCrmConversationGetPayload<{
  select: typeof historySelect;
}>;

class HistoryTargetChanged extends Error {}

@Injectable()
export class TelegramCrmManualInitialSyncWorker {
  constructor(
    private readonly prisma: PrismaService,
    private readonly runtime: TelegramCrmRuntimeManager,
    private readonly batchStore: TelegramCrmBatchStoreService,
  ) {}

  async run(claim: CrmScheduleSyncClaim, assert: AssertClaim) {
    if (claim.initialPhase === 'DIALOGS') {
      await this.runtime.withAccountHandle(
        claim.workspaceId,
        claim.accountId,
        'folder-sync',
        (handle) => this.importDialogs(claim, assert, handle),
        claim.bindingKey,
      );
      return;
    }
    if (claim.initialPhase !== 'HISTORY')
      throw new ConflictException('CRM_INITIAL_SYNC_PHASE_INVALID');
    const targets = await this.prisma.$transaction(async (tx) => {
      await assert(tx);
      return tx.telegramCrmInitialSyncTarget.findMany({
        where: { accountStageId: claim.id, status: 'PENDING' },
        orderBy: { conversationId: 'asc' },
        take: 4,
      });
    });
    if (targets.length) {
      await this.runtime.withAccountHandle(
        claim.workspaceId,
        claim.accountId,
        'sync',
        async (handle) => {
          for (const target of targets)
            await this.importHistory(claim, assert, handle, target);
        },
        claim.bindingKey,
      );
    }
    const complete = await this.prisma.$transaction(async (tx) => {
      const now = await assert(tx);
      const pending = await tx.telegramCrmInitialSyncTarget.count({
        where: { accountStageId: claim.id, status: 'PENDING' },
      });
      if (pending) {
        await this.release(tx, claim, now, {});
        return false;
      }
      await this.finishDialogPage(tx, claim, now);
      return claim.dialogPageExhausted;
    });
    if (complete)
      void this.runtime
        .wakeAccount(claim.accountId, claim.workspaceId)
        .catch(() => undefined);
  }

  private async importDialogs(
    claim: CrmScheduleSyncClaim,
    assert: AssertClaim,
    handle: TelegramCrmMtprotoHandle,
  ) {
    await this.prisma.$transaction(assert);
    if (claim.scannedDialogs >= maximumDialogs)
      throw new ConflictException('CRM_INITIAL_SYNC_DIALOG_LIMIT');
    const page = await handle.listPrivateDialogs({
      cursor: claim.dialogCursor,
      limit: Math.min(pageSize, maximumDialogs - claim.scannedDialogs),
    });
    if (
      !Number.isInteger(page.scanned) ||
      page.scanned < page.dialogs.length ||
      page.scanned > pageSize ||
      (!page.exhausted &&
        (!page.nextCursor ||
          page.nextCursor === claim.dialogCursor ||
          !page.scanned))
    )
      throw new ConflictException('CRM_INITIAL_SYNC_CURSOR_INVALID');
    if (!claim.initialActorMemberId)
      throw new ConflictException('CRM_INITIAL_SYNC_ACTOR_CHANGED');
    const initialReadEvidence = await readInitialDialogEvidence(
      this.prisma,
      claim,
      page.dialogs,
      handle,
    );
    await this.batchStore.importDialogs({
      initialReadEvidence,
      workspaceId: claim.workspaceId,
      accountId: claim.accountId,
      dialogs: page.dialogs,
      folders: page.folders,
      autoContact: {
        ownerMemberId: claim.initialActorMemberId,
        createdByUserId: claim.actorUserId,
      },
      guard: async (tx) => {
        await assert(tx);
      },
      afterStore: async (tx, counts) => {
        const now = await assert(tx);
        await tx.$queryRaw`SELECT id FROM "TelegramCrmScheduleSyncOperation" WHERE id=${claim.operationId}::uuid FOR UPDATE`;
        const totals = await tx.telegramCrmScheduleSyncAccount.aggregate({
          where: { operationId: claim.operationId },
          _sum: { scannedDialogs: true },
        });
        if (
          (totals._sum.scannedDialogs ?? 0) + page.scanned >
          maximumOperationDialogs
        )
          throw new ConflictException('CRM_INITIAL_SYNC_DIALOG_LIMIT');
        const conversations = await tx.telegramCrmConversation.findMany({
          where: {
            workspaceId: claim.workspaceId,
            mtprotoAccountId: claim.accountId,
            historyExhausted: false,
            peer: {
              telegramUserId: {
                in: page.dialogs.map((dialog) => dialog.peer.telegramUserId),
              },
            },
          },
          orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
          select: historySelect,
        });
        const already = await tx.telegramCrmInitialSyncTarget.findMany({
          where: {
            accountStageId: claim.id,
            conversationId: { in: conversations.map((row) => row.id) },
          },
          select: { conversationId: true },
        });
        const seen = new Set(already.map((row) => row.conversationId));
        let remaining = claim.olderHistoryBudget;
        const targets = conversations.filter((row) => {
          if (seen.has(row.id)) return false;
          if (row.historyCursorTelegramMessageId === null) return true;
          if (remaining <= 0) return false;
          remaining--;
          return true;
        });
        if (targets.length)
          await tx.telegramCrmInitialSyncTarget.createMany({
            data: targets.map((row) => ({
              accountStageId: claim.id,
              conversationId: row.id,
              telegramUserId: row.peer.telegramUserId,
              beforeMessageId: row.historyCursorTelegramMessageId,
            })),
          });
        await this.release(tx, claim, now, {
          initialPhase: 'HISTORY',
          nextDialogCursor: page.nextCursor,
          dialogPageExhausted: page.exhausted,
          olderHistoryBudget: remaining,
          scannedDialogs: { increment: page.scanned },
          importedPeers: { increment: counts.importedPeers },
          importedConversations: { increment: counts.importedConversations },
          importedMessages: { increment: counts.importedMessages },
        });
      },
    });
  }

  private async importHistory(
    claim: CrmScheduleSyncClaim,
    assert: AssertClaim,
    handle: TelegramCrmMtprotoHandle,
    target: TelegramCrmInitialSyncTarget,
  ) {
    const row = await this.prisma.$transaction(async (tx) => {
      await assert(tx);
      return tx.telegramCrmConversation.findFirst({
        where: {
          id: target.conversationId,
          workspaceId: claim.workspaceId,
          mtprotoAccountId: claim.accountId,
        },
        select: historySelect,
      });
    });
    if (!this.matches(row, target)) {
      await this.failHistory(
        claim,
        assert,
        target,
        'STALE',
        'CRM_INITIAL_HISTORY_CHANGED',
      );
      return;
    }
    let history: TelegramCrmMtprotoHistoryPage;
    try {
      if (!row.telegramAccessHash)
        throw new Error('CRM_INITIAL_HISTORY_PEER_UNAVAILABLE');
      history = await handle.getHistory({
        telegramUserId: target.telegramUserId,
        telegramAccessHash: row.telegramAccessHash,
        beforeTelegramMessageId: target.beforeMessageId,
        limit: historyPageSize,
      });
      if (
        history.messages.some(
          (message) => message.telegramUserId !== target.telegramUserId,
        ) ||
        (!history.exhausted &&
          (!history.nextBeforeTelegramMessageId ||
            (target.beforeMessageId !== null &&
              history.nextBeforeTelegramMessageId >= target.beforeMessageId)))
      )
        throw new Error('CRM_INITIAL_HISTORY_CURSOR_INVALID');
    } catch (error) {
      if (getTelegramFloodWaitSeconds(error)) throw error;
      await this.failHistory(
        claim,
        assert,
        target,
        'FAILED',
        'CRM_INITIAL_HISTORY_READ_FAILED',
      );
      return;
    }
    try {
      await this.batchStore.importHistoryBatch({
        workspaceId: claim.workspaceId,
        accountId: claim.accountId,
        histories: [
          {
            conversation: { id: row.id, contactId: row.contactId },
            ...history,
          },
        ],
        guard: async (tx) => {
          await assert(tx);
          const locked = await tx.$queryRaw<
            { id: string }[]
          >`SELECT id FROM "TelegramCrmConversation"
            WHERE id=${row.id} AND "workspaceId"=${claim.workspaceId} AND "mtprotoAccountId"=${claim.accountId} FOR UPDATE`;
          const current = locked.length
            ? await tx.telegramCrmConversation.findUnique({
                where: { id: row.id },
                select: historySelect,
              })
            : null;
          if (
            !this.matches(current, target) ||
            current.contactId !== row.contactId
          )
            throw new HistoryTargetChanged();
        },
        afterStore: async (tx, imported) => {
          const now = await assert(tx);
          await tx.telegramCrmInitialSyncTarget.update({
            where: { id: target.id },
            data: {
              status: 'SUCCESS',
              importedMessages: imported,
              checkedAt: now,
            },
          });
          await tx.telegramCrmScheduleSyncAccount.update({
            where: { id: claim.id },
            data: { importedMessages: { increment: imported }, updatedAt: now },
          });
        },
      });
    } catch (error) {
      if (!(error instanceof HistoryTargetChanged)) throw error;
      await this.failHistory(
        claim,
        assert,
        target,
        'STALE',
        'CRM_INITIAL_HISTORY_CHANGED',
      );
    }
  }

  private matches(
    row: HistoryConversation | null,
    target: TelegramCrmInitialSyncTarget,
  ): row is HistoryConversation {
    return Boolean(
      row &&
      row.peer.telegramUserId === target.telegramUserId &&
      !row.historyExhausted &&
      row.historyCursorTelegramMessageId === target.beforeMessageId,
    );
  }

  private async failHistory(
    claim: CrmScheduleSyncClaim,
    assert: AssertClaim,
    target: TelegramCrmInitialSyncTarget,
    status: 'STALE' | 'FAILED',
    errorCode: string,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const now = await assert(tx);
      await tx.telegramCrmInitialSyncTarget.update({
        where: { id: target.id },
        data: { status, errorCode, checkedAt: now },
      });
      await tx.telegramCrmScheduleSyncAccount.update({
        where: { id: claim.id },
        data: { historyFailures: { increment: 1 }, updatedAt: now },
      });
    });
  }

  private async finishDialogPage(
    tx: Prisma.TransactionClient,
    claim: CrmScheduleSyncClaim,
    now: Date,
  ) {
    const cursor = claim.nextDialogCursor;
    await tx.telegramCrmAccountSyncState.upsert({
      where: { mtprotoAccountId: claim.accountId },
      create: {
        workspaceId: claim.workspaceId,
        mtprotoAccountId: claim.accountId,
        initialImportStatus: claim.dialogPageExhausted
          ? 'COMPLETED'
          : 'IN_PROGRESS',
        initialImportCursor: cursor,
      },
      update: {
        initialImportStatus: claim.dialogPageExhausted
          ? 'COMPLETED'
          : 'IN_PROGRESS',
        initialImportCursor: cursor,
        lastMeaningfulSyncAt: now,
      },
    });
    if (claim.dialogPageExhausted)
      await tx.telegramCrmAccountSyncState.updateMany({
        where: {
          workspaceId: claim.workspaceId,
          mtprotoAccountId: claim.accountId,
          OR: [
            { status: 'SYNCING', lastErrorCode: null },
            { lastErrorCode: 'INITIAL_SYNC_FAILED' },
          ],
        },
        data: { status: 'IDLE', lastErrorCode: null, lastErrorMessage: null },
      });
    if (!claim.dialogPageExhausted) {
      await this.release(tx, claim, now, {
        initialPhase: 'DIALOGS',
        dialogCursor: cursor,
        nextDialogCursor: null,
      });
      return;
    }
    await tx.$queryRaw`SELECT id FROM "TelegramCrmScheduleSyncOperation" WHERE id=${claim.operationId}::uuid FOR UPDATE`;
    const used = await tx.telegramCrmScheduleSyncTarget.count({
      where: { account: { operationId: claim.operationId } },
    });
    const remaining = Math.max(0, maximumDialogs - used);
    const conversations = await tx.telegramCrmConversation.findMany({
      where: {
        workspaceId: claim.workspaceId,
        mtprotoAccountId: claim.accountId,
      },
      orderBy: { id: 'asc' },
      take: remaining + 1,
      select: { id: true, peer: { select: { telegramUserId: true } } },
    });
    if (conversations.length > remaining) {
      await tx.telegramCrmScheduleSyncAccount.update({
        where: { id: claim.id },
        data: {
          initialPhase: 'COMPLETE',
          status: 'PARTIAL',
          claimToken: null,
          dueAt: null,
          errorCode: 'CRM_SCHEDULE_SYNC_CONVERSATION_LIMIT',
          updatedAt: now,
        },
      });
      return;
    }
    if (conversations.length)
      await tx.telegramCrmScheduleSyncTarget.createMany({
        data: conversations.map((row) => ({
          accountStageId: claim.id,
          conversationId: row.id,
          telegramUserId: row.peer.telegramUserId,
        })),
      });
    await this.release(tx, claim, now, {
      initialPhase: 'COMPLETE',
      dialogCursor: cursor,
      nextDialogCursor: null,
    });
  }

  private async release(
    tx: Prisma.TransactionClient,
    claim: CrmScheduleSyncClaim,
    now: Date,
    data: Prisma.TelegramCrmScheduleSyncAccountUpdateInput,
  ) {
    await tx.telegramCrmScheduleSyncAccount.update({
      where: { id: claim.id },
      data: {
        ...data,
        status: 'PENDING',
        claimToken: null,
        dueAt: now,
        attempts: 0,
        errorCode: null,
        updatedAt: now,
      },
    });
  }
}
