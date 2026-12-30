import {
  Injectable,
  Inject,
  forwardRef,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type { CrmInitialSyncResult } from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramCrmInitialSyncRuns } from './telegram-crm-initial-sync-runs';
import { recoverCrmTruncatedHistory } from './telegram-crm-truncated-history';
import { ensureExistingCrmCards } from './telegram-crm-existing-cards';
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

@Injectable()
export class TelegramCrmInitialSyncService {
  private readonly logger = new Logger(TelegramCrmInitialSyncService.name);
  private get running() { return this.runs.running; }

  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
    @Inject(forwardRef(() => TelegramCrmRuntimeManager))
    private readonly runtime: TelegramCrmRuntimeManager,
    private readonly batchStore: TelegramCrmBatchStoreService,
    private readonly events: TelegramCrmEventHub = new TelegramCrmEventHub(),
    @Optional() private readonly emojiCache?: TelegramCrmEmojiCache,
    @Optional() private readonly runs: TelegramCrmInitialSyncRuns = new TelegramCrmInitialSyncRuns(),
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

  async runAutomatic(
    workspaceId: string,
    accountId: string,
    isCurrent: () => boolean = () => true,
  ) {
    const previous = this.running.get(`${workspaceId}:${accountId}`);
    if (previous) await previous.catch(() => undefined);
    if (!isCurrent()) return;
    const account = await this.prisma.telegramUserAccountIntegration.findFirst({
      where: { id: accountId, workspaceId },
      select: { assignedMember: { select: { id: true, userId: true } } },
    });
    const actor =
      account?.assignedMember ??
      (await this.prisma.workspaceMember.findFirst({
        where: { workspaceId },
        orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
        select: { id: true, userId: true },
      }));
    if (!account || !actor)
      throw new Error('No CRM account or workspace member for reimport');
    let result: CrmInitialSyncResult;
    do {
      if (!isCurrent()) return;
      result = await this.runForWorkspaceAccount(
        workspaceId,
        accountId,
        actor.userId,
        actor.id,
      );
    } while (!result.exhausted);
    if (!isCurrent()) return;
    await this.prisma.telegramCrmAccountSyncState.updateMany({
      where: {
        mtprotoAccountId: accountId,
        workspaceId,
        recoveryCheckpoint: { startsWith: 'DIFFERENCE_TOO_LONG' },
      },
      data: { recoveryCheckpoint: null },
    });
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
          ),
        );
      } catch {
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
  ) {
    const key = `${workspaceId}:${accountId}`;
    const current = this.running.get(key);
    if (current) return current;
    const operation = this.execute(
      workspaceId,
      accountId,
      userId,
      memberId,
    ).finally(() => this.running.delete(key));
    this.running.set(key, operation);
    return operation;
  }

  private async execute(
    workspaceId: string,
    accountId: string,
    userId: string,
    memberId: string,
  ): Promise<CrmInitialSyncResult> {
    const account = await this.prisma.telegramUserAccountIntegration.findFirst({
      where: { id: accountId, workspaceId },
      select: {
        crmSyncState: {
          select: {
            initialImportStatus: true,
            initialImportCursor: true,
            recoveryCheckpoint: true,
            emojiBackfillCreatedAt: true,
            emojiBackfillMessageId: true,
          },
        },
      },
    });
    if (!account)
      throw new NotFoundException('Telegram user account not found');
    const existing = account.crmSyncState;
    const marker = existing?.recoveryCheckpoint;
    let currentMarker = marker;
    const gapSince = marker?.startsWith('DIFFERENCE_TOO_LONG')
      ? new Date(Number(marker.split(':')[1] ?? 0) * 1_000)
      : null;
    if (gapSince && Number.isNaN(gapSince.getTime()))
      throw new Error('Invalid CRM recovery checkpoint');
    const stateKey = {
      mtprotoAccountId_workspaceId: {
        mtprotoAccountId: accountId,
        workspaceId,
      },
    };
    const refresh = existing?.initialImportStatus === 'COMPLETED';
    await this.prisma.telegramCrmAccountSyncState.upsert({
      where: stateKey,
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
    });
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
      // Before the import links old chats: this pass also moves their status and tags to the card.
      await ensureExistingCrmCards(this.prisma, {
        workspaceId,
        accountId,
        fallback: { ownerMemberId: memberId, userId },
      }).catch(() =>
        this.logger.warn('CRM cards for existing chats were not checked.'),
      );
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
              autoContact: { ownerMemberId: memberId, createdByUserId: userId },
            });
            importedPeers += stored.importedPeers;
            processedEligibleDialogs += dialogs.length;
            importedConversations += stored.importedConversations;
            importedMessages += stored.importedMessages;
            if (gapSince) {
              importedMessages += await recoverCrmTruncatedHistory({
                prisma: this.prisma,
                store: this.batchStore,
                workspaceId,
                accountId,
                dialogs,
                handle,
                since: gapSince,
                resume: (() => {
                  const [, , userId, position] = (currentMarker ?? '').split(
                    ':',
                  );
                  if (!userId || !position) return undefined;
                  const cursor =
                    position === 'done' ? ('done' as const) : Number(position);
                  return cursor === 'done' || Number.isSafeInteger(cursor)
                    ? { userId, cursor }
                    : undefined;
                })(),
                saveProgress: async (userId, cursor) => {
                  const next = `DIFFERENCE_TOO_LONG:${Math.floor(gapSince.getTime() / 1_000)}:${userId}:${cursor}`;
                  const result =
                    await this.prisma.telegramCrmAccountSyncState.updateMany({
                      where: {
                        mtprotoAccountId: accountId,
                        workspaceId,
                        recoveryCheckpoint: currentMarker,
                      },
                      data: { recoveryCheckpoint: next },
                    });
                  if (!result.count)
                    throw new Error('CRM reimport checkpoint changed');
                  currentMarker = next;
                },
              });
            }
            importedMessages += await this.importMissingRecentHistory({
              workspaceId,
              accountId,
              dialogs,
              handle,
              olderHistoryBudget,
            });
            cursor = page.nextCursor;
            exhausted = page.exhausted;
            await this.prisma.telegramCrmAccountSyncState.updateMany({
              where: {
                mtprotoAccountId: accountId,
                workspaceId,
                recoveryCheckpoint: currentMarker ?? null,
                OR: [{ initialImportCursor: null }, { initialImportCursor: { not: cursor } }],
              },
              data: { initialImportCursor: cursor },
            });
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
      const completion = await this.prisma.telegramCrmAccountSyncState.updateMany({
        where: { mtprotoAccountId: accountId, workspaceId, recoveryCheckpoint: currentMarker ?? null },
        data: {
          initialImportStatus: exhausted ? 'COMPLETED' : 'IN_PROGRESS',
          initialImportCursor: cursor,
          status: 'IDLE',
          lastErrorCode: null,
          lastErrorMessage: null,
          lastMeaningfulSyncAt: new Date(),
        },
      });
      if (exhausted && completion?.count !== 0) {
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
      try {
        await this.prisma.telegramCrmAccountSyncState.updateMany({
          where: { mtprotoAccountId: accountId, workspaceId, recoveryCheckpoint: currentMarker ?? null },
          data: {
            initialImportStatus: 'FAILED',
            status: 'FAILED',
            lastErrorCode: 'INITIAL_SYNC_FAILED',
            lastErrorMessage:
              error instanceof Error
                ? error.message.slice(0, 1_000)
                : String(error),
          },
        });
      } catch (persistenceError) {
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
