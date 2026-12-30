import { withTelegramTrackedReadDeadline } from '@api/telegram/shared/mtproto/telegram-operation-signal';
import { readCrmBlockedChats } from './telegram-crm-blocked-chats';
import { TelegramCrmFolderRefreshService } from './telegram-crm-folder-refresh.service';
import { reconcileCrmReactionHints } from './telegram-crm-reaction-reconcile';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { ensureExistingCrmCards } from './telegram-crm-existing-cards';
import { PrismaService } from '../../../prisma/prisma.service';
import type {
  TelegramCrmMtprotoCheckpoint,
  TelegramCrmMtprotoHandle,
  TelegramCrmMtprotoPeer,
  TelegramCrmMtprotoUpdate,
} from '@api/telegram/shared/mtproto/telegram-crm-mtproto.types';
import type { CrmRuntimeAccount } from './telegram-crm-account-session.service';
import { ResponseCacheService } from '../../../common/response-cache.service';
import { TelegramCrmEventHub } from './telegram-crm-event-hub.service';
import { TelegramCrmBatchStoreService } from './telegram-crm-batch-store.service';

const UPDATE_BATCH_LIMIT = 100;
const MAX_RECOVERY_SLICES = 20;
const PEER_RESOLVE_CONCURRENCY = 5;
const RECOVERY_READ_TIMEOUT_MS = 15_000;

export type TelegramCrmRecoveryResult =
  | { outcome: 'SUCCESS'; checkpoint: TelegramCrmMtprotoCheckpoint }
  | { outcome: 'RETRY' | 'REIMPORT' }
  | { outcome: 'STOPPED' };

@Injectable()
export class TelegramCrmRecoveryService {
  private active = 0;
  private readonly logger = new Logger(TelegramCrmRecoveryService.name);
  private readonly cardsEnsured = new WeakSet<TelegramCrmMtprotoHandle>();
  private readonly unreadRepaired = new WeakSet<TelegramCrmMtprotoHandle>();
  private readonly waiters: Array<() => void> = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly batchStore: TelegramCrmBatchStoreService,
    @Optional()
    private readonly folderRefresh?: TelegramCrmFolderRefreshService,
    @Optional() private readonly events?: TelegramCrmEventHub,
    @Optional() private readonly responseCache?: ResponseCacheService,
  ) {}

  async recover(input: {
    account: CrmRuntimeAccount;
    handle: TelegramCrmMtprotoHandle;
    captureQueue: () => TelegramCrmMtprotoUpdate[];
    isCurrent?: () => boolean;
    onNewConversations?: (userIds?: string[], version?: number) => void;
  }): Promise<TelegramCrmRecoveryResult> {
    await this.acquire();
    let folderRefreshNeeded = false;
    const newPeerIds = new Set<string>();
    let forceFull = false;
    let folderVersion: number | undefined;
    let markedPeerCount = 0;
    const beforeImport = async (ids: string[]) => {
      ids.forEach((id) => newPeerIds.add(id));
      if (newPeerIds.size > markedPeerCount && this.folderRefresh) {
        const dirty = await this.folderRefresh.markDirty(input.account, true);
        folderVersion = dirty.version;
        markedPeerCount = newPeerIds.size;
        if (!dirty.targeted) forceFull = true;
      }
    };
    try {
      if (input.isCurrent && !input.isCurrent()) return { outcome: 'STOPPED' };
      const syncState =
        await this.prisma.telegramCrmAccountSyncState.findUnique({
          where: { mtprotoAccountId: input.account.id },
          select: { incrementalCheckpoint: true, recoveryCheckpoint: true },
        });
      if (syncState?.recoveryCheckpoint?.startsWith('DIFFERENCE_TOO_LONG')) {
        if (!syncState.incrementalCheckpoint) {
          const baseline = await withTelegramTrackedReadDeadline(
            () => input.handle.getState(),
            RECOVERY_READ_TIMEOUT_MS,
            'CRM reimport state',
          );
          await this.prisma.telegramCrmAccountSyncState.updateMany({
            where: {
              mtprotoAccountId: input.account.id,
              workspaceId: input.account.workspaceId,
              incrementalCheckpoint: null,
            },
            data: { incrementalCheckpoint: JSON.stringify(baseline) },
          });
        }
        return { outcome: 'REIMPORT' };
      }
      let from = syncState?.incrementalCheckpoint
        ? this.parseCheckpoint(syncState.incrementalCheckpoint)
        : await withTelegramTrackedReadDeadline(
            () => input.handle.getState(),
            RECOVERY_READ_TIMEOUT_MS,
            'CRM recovery state',
          );
      if (input.isCurrent && !input.isCurrent()) return { outcome: 'STOPPED' };
      if (!syncState?.incrementalCheckpoint) {
        const captured = input.captureQueue();
        (
          await this.ensureUpdatePeers(
            input.account,
            input.handle,
            captured,
            beforeImport,
          )
        ).forEach((id) => newPeerIds.add(id));
        for (
          let index = 0;
          index < captured.length || index === 0;
          index += UPDATE_BATCH_LIMIT
        ) {
          const chunk = captured.slice(index, index + UPDATE_BATCH_LIMIT);
          const finalChunk = index + UPDATE_BATCH_LIMIT >= captured.length;
          const baseline = await this.batchStore.applyUpdates({
            workspaceId: input.account.workspaceId,
            accountId: input.account.id,
            updates: await reconcileCrmReactionHints(
              this.prisma,
              input.account,
              input.handle,
              chunk,
            ),
            checkpoint: finalChunk ? from : undefined,
          });
          if (baseline.needsRecovery) {
            throw new Error(
              'Unable to resolve Telegram peer during baseline recovery',
            );
          }
        }
      }
      for (let slice = 0; slice < MAX_RECOVERY_SLICES; slice += 1) {
        if (input.isCurrent && !input.isCurrent())
          return { outcome: 'STOPPED' };
        const difference = await withTelegramTrackedReadDeadline(
          () => input.handle.getDifference(from),
          RECOVERY_READ_TIMEOUT_MS,
          'CRM recovery difference',
        );
        if (
          difference.updates.some(
            (update) =>
              update.type === 'folders.changed' &&
              (!update.telegramUserIds || update.telegramUserIds.length > 0),
          )
        ) {
          folderRefreshNeeded = true;
          forceFull = true;
          folderVersion = (await this.folderRefresh?.markDirty(input.account))
            ?.version;
        }
        if (difference.tooLong) {
          const baseline = await withTelegramTrackedReadDeadline(
            () => input.handle.getState(),
            RECOVERY_READ_TIMEOUT_MS,
            'CRM reimport state',
          );
          await this.markReimportRequired(
            input.account,
            baseline,
            from.date,
            new Error(
              'Telegram difference was truncated; run bounded initial sync again',
            ),
          );
          return { outcome: 'REIMPORT' };
        }
        if (difference.peers.length) {
          if (this.folderRefresh) {
            const known = await this.prisma.telegramCrmConversation.findMany({
              where: {
                workspaceId: input.account.workspaceId,
                mtprotoAccountId: input.account.id,
                peer: {
                  telegramUserId: {
                    in: difference.peers.map((peer) => peer.telegramUserId),
                  },
                },
              },
              select: { peer: { select: { telegramUserId: true } } },
            });
            const knownIds = new Set(
              known.map((row) => row.peer.telegramUserId),
            );
            await beforeImport(
              difference.peers
                .filter((peer) => !knownIds.has(peer.telegramUserId))
                .map((peer) => peer.telegramUserId),
            );
          }
          const imported = await this.batchStore.importDialogs({
            workspaceId: input.account.workspaceId,
            accountId: input.account.id,
            autoContact: await this.autoContact(input.account),
            dialogs: difference.peers.map((peer) => ({
              peer,
              telegramDialogId: peer.telegramUserId,
              unreadCount: 0,
              lastMessage: null,
            })),
            preserveUnread: true,
          });
          if (imported.importedConversations > 0)
            difference.peers.forEach((peer) =>
              newPeerIds.add(peer.telegramUserId),
            );
        }
        (
          await this.ensureUpdatePeers(
            input.account,
            input.handle,
            difference.updates,
            beforeImport,
          )
        ).forEach((id) => newPeerIds.add(id));
        if (input.isCurrent && !input.isCurrent())
          return { outcome: 'STOPPED' };
        for (
          let index = 0;
          index < difference.updates.length || index === 0;
          index += UPDATE_BATCH_LIMIT
        ) {
          if (input.isCurrent && !input.isCurrent())
            return { outcome: 'STOPPED' };
          const chunk = difference.updates.slice(
            index,
            index + UPDATE_BATCH_LIMIT,
          );
          const stored = await this.batchStore.applyUpdates({
            workspaceId: input.account.workspaceId,
            accountId: input.account.id,
            updates: await reconcileCrmReactionHints(
              this.prisma,
              input.account,
              input.handle,
              chunk,
            ),
            checkpoint:
              index + UPDATE_BATCH_LIMIT >= difference.updates.length
                ? difference.checkpoint
                : undefined,
          });
          if (stored.needsRecovery) {
            throw new Error('Telegram difference contains an unresolved peer');
          }
        }
        from = difference.checkpoint;
        if (difference.final) {
          if (!this.cardsEnsured.has(input.handle)) {
            this.cardsEnsured.add(input.handle);
            void this.ensureExistingCards(input);
          }
          const actions = input.handle.chatActions;
          if (
            actions?.getReadStates &&
            !this.unreadRepaired.has(input.handle)
          ) {
            this.unreadRepaired.add(input.handle);
            void this.batchStore
              .repairUnreadAfterRecovery(
                input.account,
                actions,
                input.isCurrent ?? (() => true),
              )
              .catch(() => this.unreadRepaired.delete(input.handle));
          }
          return { outcome: 'SUCCESS', checkpoint: from };
        }
      }
      await this.setMarker(input.account, `SLICE_LIMIT:${from.pts}`);
      return { outcome: 'RETRY' };
    } finally {
      this.release();
      if (input.isCurrent && !input.isCurrent())
        this.folderRefresh?.abandonTargeted(input.account.id);
      if (folderRefreshNeeded || forceFull)
        input.onNewConversations?.(undefined, folderVersion);
      else if (newPeerIds.size)
        input.onNewConversations?.([...newPeerIds], folderVersion);
    }
  }

  async writeFailure(account: CrmRuntimeAccount, code: string, error: unknown) {
    const message =
      error instanceof Error ? error.message.slice(0, 1_000) : String(error);
    await this.prisma.telegramCrmAccountSyncState.upsert({
      where: { mtprotoAccountId: account.id },
      create: {
        mtprotoAccountId: account.id,
        workspaceId: account.workspaceId,
        status: 'FAILED',
        lastErrorCode: code,
        lastErrorMessage: message,
      },
      update: {
        status: 'FAILED',
        lastErrorCode: code,
        lastErrorMessage: message,
      },
    });
  }

  private async markReimportRequired(
    account: CrmRuntimeAccount,
    baseline: TelegramCrmMtprotoCheckpoint,
    since: number,
    error: unknown,
  ) {
    const message =
      error instanceof Error ? error.message.slice(0, 1_000) : String(error);
    await this.prisma.telegramCrmAccountSyncState.upsert({
      where: { mtprotoAccountId: account.id },
      create: {
        mtprotoAccountId: account.id,
        workspaceId: account.workspaceId,
        status: 'FAILED',
        initialImportStatus: 'NOT_STARTED',
        initialImportCursor: null,
        incrementalCheckpoint: JSON.stringify(baseline),
        recoveryCheckpoint: `DIFFERENCE_TOO_LONG:${since}`,
        lastErrorCode: 'DIFFERENCE_TOO_LONG_REIMPORT_REQUIRED',
        lastErrorMessage: message,
      },
      update: {
        status: 'FAILED',
        initialImportStatus: 'NOT_STARTED',
        initialImportCursor: null,
        incrementalCheckpoint: JSON.stringify(baseline),
        recoveryCheckpoint: `DIFFERENCE_TOO_LONG:${since}`,
        lastErrorCode: 'DIFFERENCE_TOO_LONG_REIMPORT_REQUIRED',
        lastErrorMessage: message,
      },
    });
  }

  async setMarker(account: CrmRuntimeAccount, marker: string) {
    await this.prisma.telegramCrmAccountSyncState.upsert({
      where: { mtprotoAccountId: account.id },
      create: {
        mtprotoAccountId: account.id,
        workspaceId: account.workspaceId,
        status: 'RECOVERING',
        recoveryCheckpoint: marker,
      },
      update: { status: 'RECOVERING', recoveryCheckpoint: marker },
    });
  }

  private async ensureUpdatePeers(
    account: CrmRuntimeAccount,
    handle: TelegramCrmMtprotoHandle,
    updates: TelegramCrmMtprotoUpdate[],
    beforeImport: (ids: string[]) => Promise<void>,
  ) {
    const userIds = [
      ...new Set(
        updates.flatMap((update) =>
          update.type === 'message.new' || update.type === 'message.edited'
            ? [update.message.telegramUserId]
            : [],
        ),
      ),
    ];
    if (!userIds.length) return [];
    const known = await this.prisma.telegramCrmConversation.findMany({
      where: {
        workspaceId: account.workspaceId,
        mtprotoAccountId: account.id,
        peer: { telegramUserId: { in: userIds } },
      },
      select: { peer: { select: { telegramUserId: true } } },
    });
    const knownIds = new Set(known.map((row) => row.peer.telegramUserId));
    // A chat removed for good is not even looked up in Telegram.
    const { blocked } = await readCrmBlockedChats(
      this.prisma,
      { workspaceId: account.workspaceId, accountId: account.id },
      userIds,
    );
    const unresolved = userIds.filter(
      (id) => !knownIds.has(id) && !blocked.has(id),
    );
    const peers: TelegramCrmMtprotoPeer[] = [];
    for (
      let index = 0;
      index < unresolved.length;
      index += PEER_RESOLVE_CONCURRENCY
    ) {
      peers.push(
        ...(await Promise.all(
          unresolved
            .slice(index, index + PEER_RESOLVE_CONCURRENCY)
            .map((telegramUserId) =>
              withTelegramTrackedReadDeadline(
                () => handle.resolvePrivatePeer({ telegramUserId }),
                RECOVERY_READ_TIMEOUT_MS,
                'CRM recovery peer',
              ),
            ),
        )),
      );
    }
    if (!peers.length) return [];
    await beforeImport(peers.map((peer) => peer.telegramUserId));
    const imported = await this.batchStore.importDialogs({
      workspaceId: account.workspaceId,
      accountId: account.id,
      autoContact: await this.autoContact(account),
      dialogs: peers.map((peer) => ({
        peer,
        telegramDialogId: peer.telegramUserId,
        unreadCount: 0,
        lastMessage: null,
      })),
      preserveUnread: true,
    });
    return imported.importedConversations > 0
      ? peers.map((peer) => peer.telegramUserId)
      : [];
  }

  /** Runs beside message recovery and never delays or fails it. */
  private async ensureExistingCards({
    account,
    handle,
    isCurrent,
  }: {
    account: CrmRuntimeAccount;
    handle: TelegramCrmMtprotoHandle;
    isCurrent?: () => boolean;
  }) {
    try {
      const { ownerMemberId, createdByUserId } =
        await this.autoContact(account);
      const { linked, failed } = await ensureExistingCrmCards(this.prisma, {
        workspaceId: account.workspaceId,
        accountId: account.id,
        fallback: { ownerMemberId, userId: createdByUserId },
        isCurrent,
      });
      if (linked) {
        this.responseCache?.clearWorkspacePath(
          account.workspaceId,
          '/telegram-crm/contacts',
        );
        // Open chat lists reload on this event.
        this.events?.emit({
          type: 'folders.updated',
          workspaceId: account.workspaceId,
          occurredAt: new Date().toISOString(),
          ownerMemberId: null,
        });
      }
      if (failed) {
        this.cardsEnsured.delete(handle);
        this.logger.warn(`CRM cards were not created for ${failed} chats.`);
      }
    } catch (error) {
      this.cardsEnsured.delete(handle);
      this.logger.warn(
        `CRM cards for existing chats were not checked: ${error instanceof Error ? error.name : 'unknown error'}.`,
      );
    }
  }

  private async autoContact(account: CrmRuntimeAccount) {
    const current = await this.prisma.telegramUserAccountIntegration.findFirst({
      where: { id: account.id, workspaceId: account.workspaceId },
      select: { assignedMember: { select: { id: true, userId: true } } },
    });
    const actor =
      current?.assignedMember ??
      (await this.prisma.workspaceMember.findFirst({
        where: { workspaceId: account.workspaceId },
        orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
        select: { id: true, userId: true },
      }));
    return {
      ownerMemberId: actor?.id ?? null,
      createdByUserId: actor?.userId ?? null,
      onlyNewConversations: true,
    };
  }

  private parseCheckpoint(value: string) {
    const parsed = JSON.parse(value) as Record<string, unknown>;
    for (const key of ['pts', 'qts', 'date', 'seq']) {
      if (!Number.isInteger(parsed[key])) {
        throw new Error('Invalid CRM sync checkpoint');
      }
    }
    return parsed as TelegramCrmMtprotoCheckpoint;
  }

  private async acquire() {
    if (this.active < 2) {
      this.active += 1;
      return;
    }
    await new Promise<void>((resolve) => this.waiters.push(resolve));
    this.active += 1;
  }

  private release() {
    this.active = Math.max(0, this.active - 1);
    this.waiters.shift()?.();
  }
}
