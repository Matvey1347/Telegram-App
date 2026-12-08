import { Prisma } from '@prisma/client';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import { Injectable, Logger, Optional } from '@nestjs/common';
import type { CrmInitialSyncResult } from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramCrmBatchStoreService } from './telegram-crm-batch-store.service';
import { TelegramCrmRuntimeManager } from './telegram-crm-runtime-manager.service';
import { TelegramCrmEventHub } from './telegram-crm-event-hub.service';
import type {
  TelegramCrmMtprotoDialog,
  TelegramCrmMtprotoHandle,
} from '@api/telegram/shared/mtproto/telegram-crm-mtproto.types';

import { TelegramCrmEmojiCache } from './telegram-crm-emoji-cache.service';

const DIALOG_PAGE_SIZE = 100;
const MAX_SCANNED_DIALOGS = 2_000;
const MAX_IMPORTED_DIALOGS = 1_000;
const RECENT_HISTORY_SIZE = 51;
const HISTORY_FETCH_CONCURRENCY = 4;
const HISTORY_STORE_CONVERSATIONS = 20;
const DAILY_OLDER_HISTORY_CONVERSATIONS = 20;

export class CrmInitialSyncDeferred extends Error {}

export async function readManualCrmInitialSyncFence(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  accountId: string,
  expected?: string | null,
) {
  // Serialize daily business commits with manual admission; no lock around Telegram.
  await acquirePostgresTransactionLock(tx, `crm-schedule-sync:${workspaceId}`);
  const latest = await tx.telegramCrmScheduleSyncAccount.findFirst({
    where: { accountId, operation: { workspaceId, mode: 'FULL' } },
    orderBy: [{ operation: { acceptedAt: 'desc' } }, { id: 'desc' }],
    select: { id: true, status: true },
  });
  const identity = latest?.id ?? null;
  if (
    latest?.status === 'PENDING' ||
    latest?.status === 'RUNNING' ||
    (expected !== undefined && identity !== expected)
  )
    throw new CrmInitialSyncDeferred();
  return identity;
}

@Injectable()
export class TelegramCrmInitialSyncService {
  private readonly logger = new Logger(TelegramCrmInitialSyncService.name);
  private readonly running = new Map<string, Promise<CrmInitialSyncResult>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly runtime: TelegramCrmRuntimeManager,
    private readonly batchStore: TelegramCrmBatchStoreService,
    private readonly events: TelegramCrmEventHub = new TelegramCrmEventHub(),
    @Optional() private readonly emojiCache?: TelegramCrmEmojiCache,
  ) {}

  async run(userId: string, accountId: string) {
    const access = await this.authorization.require(
      userId,
      'adSales.crm.editAny',
    );
    return this.runForWorkspaceAccount(
      access.workspaceId,
      accountId,
      userId,
      access.memberId,
    );
  }

  async runWorkspace(workspaceId: string) {
    const accounts = await this.prisma.telegramUserAccountIntegration.findMany({
      where: {
        workspaceId,
        crmSyncEnabled: true,
        isActive: true,
        status: 'connected',
        sessionEncrypted: { not: null },
        sessionIv: { not: null },
        sessionAuthTag: { not: null },
      },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        assignedMember: { select: { id: true, userId: true } },
      },
    });
    if (!accounts.length) {
      return {
        skipped: true,
        summary: 'No selected connected MTProto CRM sources.',
        details: { accountsProcessed: 0, accountsFailed: 0 },
      };
    }
    const fallbackMember = await this.prisma.workspaceMember.findFirst({
      where: { workspaceId },
      orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, userId: true },
    });
    if (!fallbackMember)
      throw new Error('Workspace has no member for CRM attribution');

    const results: CrmInitialSyncResult[] = [];
    const failures: string[] = [];
    for (const account of accounts) {
      const actor = account.assignedMember ?? fallbackMember;
      try {
        results.push(
          await this.runForWorkspaceAccount(
            workspaceId,
            account.id,
            actor.userId,
            actor.id,
            true,
          ),
        );
      } catch (error) {
        if (!(error instanceof CrmInitialSyncDeferred))
          failures.push(account.id);
      }
    }
    try {
      await this.emojiCache?.prune(workspaceId);
    } catch {
      this.logger.warn(
        'CRM custom emoji cache pruning deferred to the next synchronization',
      );
    }
    if (failures.length) {
      throw new Error(
        `Telegram CRM sync failed for ${failures.length} of ${accounts.length} selected accounts`,
      );
    }
    return {
      summary: `Synchronized ${results.length} MTProto CRM sources; imported ${results.reduce((total, item) => total + item.importedMessages, 0)} messages.`,
      details: {
        accountsProcessed: results.length,
        accountsFailed: 0,
        importedMessages: results.reduce(
          (total, item) => total + item.importedMessages,
          0,
        ),
        importedConversations: results.reduce(
          (total, item) => total + item.importedConversations,
          0,
        ),
      },
    };
  }

  private runForWorkspaceAccount(
    workspaceId: string,
    accountId: string,
    userId: string,
    memberId: string,
    respectManual = false,
  ) {
    const key = `${workspaceId}:${accountId}`;
    const current = this.running.get(key);
    if (current) return current;
    const operation = this.execute(
      workspaceId,
      accountId,
      userId,
      memberId,
      respectManual,
    ).finally(() => this.running.delete(key));
    this.running.set(key, operation);
    return operation;
  }

  private async execute(
    workspaceId: string,
    accountId: string,
    userId: string,
    memberId: string,
    respectManual: boolean,
  ): Promise<CrmInitialSyncResult> {
    const generation = respectManual
      ? await this.prisma.$transaction((tx) =>
          readManualCrmInitialSyncFence(tx, workspaceId, accountId),
        )
      : undefined;
    const guard = respectManual
      ? async (tx: Prisma.TransactionClient) => {
          await readManualCrmInitialSyncFence(
            tx,
            workspaceId,
            accountId,
            generation,
          );
        }
      : undefined;
    const write = <T>(action: (tx: Prisma.TransactionClient) => Promise<T>) =>
      guard
        ? this.prisma.$transaction(async (tx) => {
            await guard(tx);
            return action(tx);
          })
        : action(this.prisma);
    const existing = await this.prisma.telegramCrmAccountSyncState.findFirst({
      where: { mtprotoAccountId: accountId, workspaceId },
      select: {
        initialImportStatus: true,
        initialImportCursor: true,
        emojiBackfillCreatedAt: true,
        emojiBackfillMessageId: true,
      },
    });
    const refresh = existing?.initialImportStatus === 'COMPLETED';
    await write((tx) =>
      tx.telegramCrmAccountSyncState.upsert({
        where: { mtprotoAccountId: accountId },
        create: {
          mtprotoAccountId: accountId,
          workspaceId,
          initialImportStatus: 'IN_PROGRESS',
          initialImportCursor: refresh
            ? null
            : (existing?.initialImportCursor ?? null),
          status: 'SYNCING',
        },
        update: {
          initialImportStatus: 'IN_PROGRESS',
          status: 'SYNCING',
          lastErrorCode: null,
          lastErrorMessage: null,
        },
      }),
    );
    let scannedDialogs = 0;
    let importedPeers = 0;
    let importedConversations = 0;
    let processedEligibleDialogs = 0;
    let importedMessages = 0;
    let totalDialogs = 0;
    let cursor = refresh ? null : (existing?.initialImportCursor ?? null);
    const olderHistoryBudget = {
      remaining: refresh ? DAILY_OLDER_HISTORY_CONVERSATIONS : 0,
    };
    let exhausted = false;
    const emitProgress = (
      phase: 'STARTED' | 'RUNNING' | 'COMPLETED' | 'FAILED',
    ) => {
      this.events.emit({
        type: 'sync.progress',
        workspaceId,
        occurredAt: new Date().toISOString(),
        accountId,
        ownerMemberId: memberId,
        phase,
        scannedDialogs,
        importedPeers,
        importedConversations,
        importedMessages,
        current: scannedDialogs,
        total: Math.max(totalDialogs, scannedDialogs),
      });
    };
    emitProgress('STARTED');
    try {
      await this.runtime.withAccountHandle(
        workspaceId,
        accountId,
        'folder-sync',
        async (handle) => {
          while (
            scannedDialogs < MAX_SCANNED_DIALOGS &&
            processedEligibleDialogs < MAX_IMPORTED_DIALOGS
          ) {
            const page = await handle.listPrivateDialogs({
              cursor,
              limit: Math.min(
                DIALOG_PAGE_SIZE,
                MAX_SCANNED_DIALOGS - scannedDialogs,
                MAX_IMPORTED_DIALOGS - processedEligibleDialogs,
              ),
            });
            if (
              !page.exhausted &&
              (!page.nextCursor ||
                page.nextCursor === cursor ||
                page.scanned === 0)
            ) {
              throw new Error(
                'Telegram dialog pagination stopped before the end of the list',
              );
            }
            scannedDialogs += page.scanned;
            totalDialogs = Math.max(totalDialogs, page.total ?? scannedDialogs);
            const dialogs = page.dialogs;
            const stored = await this.batchStore.importDialogs({
              workspaceId,
              accountId,
              dialogs,
              folders: page.folders,
              ...(guard && { guard }),
              autoContact: { ownerMemberId: memberId, createdByUserId: userId },
            });
            importedPeers += stored.importedPeers;
            processedEligibleDialogs += dialogs.length;
            importedConversations += stored.importedConversations;
            importedMessages += stored.importedMessages;
            importedMessages += await this.importMissingRecentHistory({
              workspaceId,
              accountId,
              dialogs,
              handle,
              olderHistoryBudget,
              guard,
            });
            cursor = page.nextCursor;
            exhausted = page.exhausted;
            await write((tx) =>
              tx.telegramCrmAccountSyncState.updateMany({
                where: {
                  mtprotoAccountId: accountId,
                  workspaceId,
                  NOT: { initialImportCursor: cursor },
                },
                data: { initialImportCursor: cursor },
              }),
            );
            emitProgress('RUNNING');
            if (exhausted) break;
          }
          try {
            const emojiCursor =
              existing?.emojiBackfillMessageId &&
              existing.emojiBackfillCreatedAt
                ? {
                    id: existing.emojiBackfillMessageId,
                    createdAt: existing.emojiBackfillCreatedAt,
                  }
                : null;
            await this.emojiCache?.warm(
              workspaceId,
              accountId,
              emojiCursor,
              handle,
            );
          } catch {
            this.logger.warn(
              'CRM custom emoji warm-up deferred to the next account synchronization',
            );
          }
        },
      );
      await write((tx) =>
        tx.telegramCrmAccountSyncState.update({
          where: { mtprotoAccountId: accountId },
          data: {
            initialImportStatus: exhausted ? 'COMPLETED' : 'IN_PROGRESS',
            initialImportCursor: cursor,
            status: 'IDLE',
            lastErrorCode: null,
            lastErrorMessage: null,
            lastMeaningfulSyncAt: new Date(),
          },
        }),
      );
      if (exhausted) {
        await this.runtime.wakeAccount(accountId, workspaceId);
      }
      emitProgress('COMPLETED');
      return {
        accountId,
        scannedDialogs,
        importedPeers,
        importedConversations,
        importedMessages,
        nextCursor: cursor,
        exhausted,
      };
    } catch (error) {
      if (error instanceof CrmInitialSyncDeferred) throw error;
      try {
        await write((tx) =>
          tx.telegramCrmAccountSyncState.updateMany({
            where: { mtprotoAccountId: accountId, workspaceId },
            data: {
              initialImportStatus: 'FAILED',
              status: 'FAILED',
              lastErrorCode: 'INITIAL_SYNC_FAILED',
              lastErrorMessage:
                error instanceof Error
                  ? error.message.slice(0, 1_000)
                  : String(error),
            },
          }),
        );
      } catch (persistenceError) {
        if (persistenceError instanceof CrmInitialSyncDeferred)
          throw persistenceError;
        this.logger.warn(
          `Could not persist failed CRM sync state for account ${accountId}: ${persistenceError instanceof Error ? persistenceError.message : String(persistenceError)}`,
        );
      } finally {
        emitProgress('FAILED');
      }
      throw error;
    }
  }

  private async importMissingRecentHistory(input: {
    workspaceId: string;
    accountId: string;
    dialogs: TelegramCrmMtprotoDialog[];
    handle: TelegramCrmMtprotoHandle;
    olderHistoryBudget: { remaining: number };
    guard?: (tx: Prisma.TransactionClient) => Promise<void>;
  }) {
    if (!input.dialogs.length) return 0;
    const dialogByUserId = new Map(
      input.dialogs.map((dialog) => [dialog.peer.telegramUserId, dialog]),
    );
    const conversations = await this.prisma.telegramCrmConversation.findMany({
      where: {
        workspaceId: input.workspaceId,
        mtprotoAccountId: input.accountId,
        historyExhausted: false,
        peer: { telegramUserId: { in: [...dialogByUserId.keys()] } },
      },
      select: {
        id: true,
        contactId: true,
        telegramAccessHash: true,
        historyCursorTelegramMessageId: true,
        updatedAt: true,
        peer: { select: { telegramUserId: true } },
      },
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
    });
    const conversationsToImport = conversations.filter((conversation) => {
      if (conversation.historyCursorTelegramMessageId == null) return true;
      if (input.olderHistoryBudget.remaining <= 0) return false;
      input.olderHistoryBudget.remaining -= 1;
      return true;
    });
    if (!conversationsToImport.length) return 0;
    const histories = [] as Array<{
      conversation: { id: string; contactId: string | null };
      messages: Awaited<
        ReturnType<TelegramCrmMtprotoHandle['getHistory']>
      >['messages'];
      nextBeforeTelegramMessageId: number | null;
      exhausted: boolean;
    }>;
    for (
      let offset = 0;
      offset < conversationsToImport.length;
      offset += HISTORY_FETCH_CONCURRENCY
    ) {
      const chunk = conversationsToImport.slice(
        offset,
        offset + HISTORY_FETCH_CONCURRENCY,
      );
      histories.push(
        ...(await Promise.all(
          chunk.map(async (conversation) => {
            const dialog = dialogByUserId.get(
              conversation.peer.telegramUserId,
            )!;
            const history = await input.handle.getHistory({
              telegramUserId: conversation.peer.telegramUserId,
              telegramAccessHash:
                conversation.telegramAccessHash ??
                dialog.peer.telegramAccessHash,
              beforeTelegramMessageId:
                conversation.historyCursorTelegramMessageId,
              limit: RECENT_HISTORY_SIZE,
            });
            return {
              conversation: {
                id: conversation.id,
                contactId: conversation.contactId,
              },
              ...history,
            };
          }),
        )),
      );
    }
    let imported = 0;
    for (
      let offset = 0;
      offset < histories.length;
      offset += HISTORY_STORE_CONVERSATIONS
    ) {
      const stored = await this.batchStore.importHistoryBatch({
        workspaceId: input.workspaceId,
        accountId: input.accountId,
        ...(input.guard && { guard: input.guard }),
        histories: histories.slice(
          offset,
          offset + HISTORY_STORE_CONVERSATIONS,
        ),
      });
      imported += stored.imported;
    }
    return imported;
  }
}
