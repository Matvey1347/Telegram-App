import { shutdownCrmRuntime, stopCrmRuntimeTransports } from './telegram-crm-runtime-cleanup';
import { CrmTemporaryConnections } from './telegram-crm-temporary-connections';
import { prepareCrmRuntimeStartup } from './telegram-crm-runtime-startup-diagnostics';
import { createCrmInitialSyncResolver, scheduleCrmReimport } from './telegram-crm-automatic-reimport';
import { CrmRuntimeQueue, type CrmRuntimeQueueCounter } from './telegram-crm-runtime-queue';
import { TelegramCrmFolderRefreshService } from './telegram-crm-folder-refresh.service';
import { crmRuntimeEnabled } from '../../../config/deployment-config';
import { reconcileCrmReactionHints } from './telegram-crm-reaction-reconcile';
import { CrmAccountNotReadyHere, withCrmAccountHandle } from './telegram-crm-runtime-operations';
import { TelegramLeadTransportEvents } from '@api/telegram/shared/mtproto/telegram-lead-transport-events';
import { TelegramOperatorSessionHandoff } from '@api/telegram/shared/mtproto/telegram-mtproto-session-pool';
import {
  notifyCrmReauthentication,
  reconcileCrmRevokedNotifications,
  waitForCrmStartupBudget,
} from './telegram-crm-runtime-notifications';
import {
  ConflictException,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
  Optional,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { TelegramUserAccountStatus } from '@prisma/client';
import type { Subscription } from 'rxjs';
import { TelegramAccountRuntimeNotifier } from '../../../common/telegram-account-runtime-notifier.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramCrmMtprotoAdapter } from '@api/telegram/shared/mtproto/telegram-crm-mtproto.adapter';
import type {
  TelegramCrmMtprotoHandle,
  TelegramCrmMtprotoUpdate,
} from '@api/telegram/shared/mtproto/telegram-crm-mtproto.types';
import {
  isRevokedTelegramSessionError,
  telegramRevokedSessionErrorCode,
} from '@api/telegram/shared/mtproto/telegram-session-errors';
import {
  type CrmRuntimeAccount,
  TelegramCrmAccountSessionService,
} from './telegram-crm-account-session.service';
import { TelegramCrmBatchStoreService } from './telegram-crm-batch-store.service';
import { TelegramCrmRecoveryService } from './telegram-crm-recovery.service';
import {
  closeCrmTransport,
  CRM_RUNTIME_POLICY,
  sameCrmRuntimeSession,
  type TelegramCrmManagedAccount as ManagedAccount,
} from './telegram-crm-runtime.policy';
import { OperationsNotificationStoreService } from '../../operations/notifications/operations-notification-store.service';
import { OperationsNotificationPublisherService } from '../../operations/notifications/operations-notification-publisher.service';
import { CRM_RUNTIME_LEASE_TTL_MS, TelegramCrmRuntimeLeaseService } from './telegram-crm-runtime-lease.service';

@Injectable()
export class TelegramCrmRuntimeManager
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(TelegramCrmRuntimeManager.name);
  private readonly temporaryConnections = new CrmTemporaryConnections();
  private readonly folderFences = new Map<string, Promise<void>>();
  private readonly accounts = new Map<string, ManagedAccount>();
  private notifierSubscription?: Subscription;
  private runtimeHeldByAnotherInstance = false;
  private runtimeLeaseOwned = false;
  private leaseLossClosing = false;
  private readonly runtimeEnabled = crmRuntimeEnabled();
  private reacquiring?: Promise<boolean>;
  private startupLeaseDenied = false;
  private startupLeaseRetry?: NodeJS.Timeout;
  private shuttingDown = false;
  private readonly queuedCounter: CrmRuntimeQueueCounter = { total: 0 };

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: TelegramCrmAccountSessionService,
    private readonly adapter: TelegramCrmMtprotoAdapter,
    private readonly batchStore: TelegramCrmBatchStoreService,
    private readonly notifier: TelegramAccountRuntimeNotifier,
    private readonly recoveryService: TelegramCrmRecoveryService,
    @Optional()
    private readonly notifications?: OperationsNotificationStoreService,
    @Optional()
    private readonly notificationPublisher?: OperationsNotificationPublisherService,
    private readonly runtimeLease?: TelegramCrmRuntimeLeaseService,
    @Optional() private readonly leadEvents?: TelegramLeadTransportEvents,
    @Optional()
    private readonly folderRefresh?: TelegramCrmFolderRefreshService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  async onApplicationBootstrap() {
    const { accounts, leaseAcquired: acquired } = await prepareCrmRuntimeStartup({
      logger: this.logger, runtimeEnabled: this.runtimeEnabled, leaseServicePresent: Boolean(this.runtimeLease),
      moduleRef: this.moduleRef, limit: CRM_RUNTIME_POLICY.startupAccountLimit,
      readAccounts: () => this.sessions.startupAccounts(CRM_RUNTIME_POLICY.startupAccountLimit + 1),
      acquire: () => this.acquireRuntimeLease(false),
    });
    if (!this.runtimeEnabled) {
      this.runtimeHeldByAnotherInstance = true;
      return;
    }
    if (accounts.length > CRM_RUNTIME_POLICY.startupAccountLimit) {
      throw new Error(`CRM runtime account safety limit exceeded (${CRM_RUNTIME_POLICY.startupAccountLimit})`);
    }
    if (accounts.length && !acquired) {
      this.startupLeaseDenied = true;
      this.scheduleStartupLeaseRetry();
      return;
    }
    this.subscribeToAccountChanges();
    const startupConnections = this.connectStartupAccounts(accounts);
    await this.reconcileRevokedAccountNotifications();
    await waitForCrmStartupBudget(startupConnections);
  }
  async onApplicationShutdown() {
    this.shuttingDown = true;
    await shutdownCrmRuntime({
      accounts: () => this.accounts.values(), stop: (id) => this.stop(id), temporary: this.temporaryConnections,
      reacquiring: this.reacquiring, retryTimer: this.startupLeaseRetry, subscription: this.notifierSubscription, lease: this.runtimeLease,
    });
    this.startupLeaseRetry = undefined;
  }
  async withAccountHandle<T>(
    workspaceId: string,
    accountId: string,
    purpose: 'sync' | 'send' | 'folder-sync' | 'local-manual',
    operation: (handle: TelegramCrmMtprotoHandle) => Promise<T>,
  ) {
    await this.ensureRuntimeOwnership();
    if (this.runtimeEnabled && !this.shuttingDown && !this.runtimeLeaseOwned && !this.runtimeHeldByAnotherInstance) await this.acquireRuntimeLease();
    return withCrmAccountHandle({
      workspaceId,
      accountId,
      purpose: purpose === 'folder-sync' ? 'sync' : purpose,
      operation: (handle) => {
        const managed = this.accounts.get(accountId);
        if (
          managed?.handle === handle &&
          this.folderRefresh?.needsRetry(accountId)
        )
          this.refreshFolders(managed);
        return purpose === 'folder-sync' && this.folderRefresh
          ? this.folderRefresh.withAccountScan(accountId, () =>
              operation(handle),
            )
          : operation(handle);
      },
      isBlocked: () => !this.runtimeEnabled || !this.runtimeLeaseOwned || this.runtimeHeldByAnotherInstance || this.shuttingDown,
      temporaryConnections: this.temporaryConnections,
      sessions: this.sessions,
      adapter: this.adapter,
      getManaged: (id) => this.accounts.get(id),
    });
  }
  private scheduleStartupLeaseRetry() {
    if (this.startupLeaseRetry || this.shuttingDown || this.leaseLossClosing || !this.startupLeaseDenied)
      return;
    this.startupLeaseRetry = setTimeout(() => {
      this.startupLeaseRetry = undefined;
      void this.ensureRuntimeOwnership().catch(() =>
        this.logger.warn('Telegram CRM runtime startup recovery failed.'),
      );
    }, CRM_RUNTIME_LEASE_TTL_MS + 1_000);
    this.startupLeaseRetry.unref?.();
  }
  private async ensureRuntimeOwnership() {
    if (this.reacquiring) await this.reacquiring;
    else if (
      this.runtimeEnabled &&
      this.runtimeHeldByAnotherInstance &&
      this.startupLeaseDenied &&
      !this.leaseLossClosing &&
      !this.shuttingDown
    ) {
      this.reacquiring = this.recoverRuntimeOwnership().finally(() => {
        this.reacquiring = undefined;
        this.scheduleStartupLeaseRetry();
      });
      await this.reacquiring;
    }
  }

  liveAccountIds(workspaceId: string) {
    return [...this.accounts.values()]
      .filter(
        (item) =>
          item.account.workspaceId === workspaceId &&
          item.handle?.leadDiscovery,
      )
      .map((item) => item.account.id);
  }
  async withLiveAccountHandle<T>(
    workspaceId: string,
    accountId: string,
    operation: (handle: TelegramCrmMtprotoHandle) => Promise<T>,
  ): Promise<T> {
    await this.ensureRuntimeOwnership();
    const managed = this.accounts.get(accountId);
    await managed?.connecting;
    const current = await this.sessions.find(accountId, workspaceId);
    if (!current || !this.sessions.isLiveEligible(current))
      throw new ConflictException('LEAD_EXISTING_LIVE_ACCOUNT_REQUIRED');
    if (
      this.runtimeHeldByAnotherInstance ||
      this.shuttingDown ||
      !managed?.handle
    )
      throw new CrmAccountNotReadyHere('LEAD_EXISTING_LIVE_ACCOUNT_REQUIRED');
    if (
      !managed.handle.leadDiscovery ||
      managed.account.workspaceId !== workspaceId
    )
      throw new ConflictException('LEAD_EXISTING_LIVE_ACCOUNT_REQUIRED');
    if (this.folderRefresh?.needsRetry(accountId)) this.refreshFolders(managed);
    return operation(managed.handle);
  }

  async requestRecovery(accountId: string) {
    const managed = this.accounts.get(accountId);
    if (!managed?.handle) return;
    await this.recover(managed);
  }

  wakeAccount(accountId: string, workspaceId: string) {
    return this.reconcile(accountId, workspaceId);
  }

  private async reconcile(accountId: string, workspaceId?: string) {
    if (this.shuttingDown || !this.runtimeEnabled) return;
    const account = await this.sessions.find(accountId, workspaceId);
    if (this.shuttingDown) return;
    if (!account || !this.sessions.isLiveEligible(account)) {
      await this.stop(accountId);
      return;
    }
    if (this.leaseLossClosing) return;
    if (this.startupLeaseDenied) await this.ensureRuntimeOwnership();
    else if (!(await this.acquireRuntimeLease())) return;
    if (!this.runtimeLeaseOwned) return;
    const current = this.accounts.get(accountId);
    if (
      current &&
      sameCrmRuntimeSession(current.account, account) &&
      (current.handle || current.connecting || current.retryTimer)
    ) {
      return;
    }
    await this.stop(accountId);
    await this.start(account);
  }
  private async acquireRuntimeLease(logDenial = true) {
    if (!this.runtimeLease) throw new Error('CRM runtime lease is unavailable');
    if (this.shuttingDown || this.leaseLossClosing) return false;
    const acquired = await this.runtimeLease.acquire();
    if (this.shuttingDown) { if (acquired) await this.runtimeLease.release(); return false; }
    if (this.leaseLossClosing) return false;
    if (!acquired) {
      this.runtimeLeaseOwned = false;
      this.runtimeHeldByAnotherInstance = true;
      this.startupLeaseDenied = true;
      this.scheduleStartupLeaseRetry();
      if (logDenial) this.logger.warn(
        'Telegram CRM runtime is already owned by another application instance; skipping MTProto connections.',
      );
      return false;
    }
    this.runtimeHeldByAnotherInstance = false;
    this.runtimeLeaseOwned = true;
    this.runtimeLease.startRenewing(() => void this.handleRuntimeLeaseLost());
    return true;
  }
  private async recoverRuntimeOwnership() {
    if (!(await this.acquireRuntimeLease())) return false;
    try {
      if (this.shuttingDown) return false;
      const accounts = await this.sessions.startupAccounts(
        CRM_RUNTIME_POLICY.startupAccountLimit + 1,
      );
      if (accounts.length > CRM_RUNTIME_POLICY.startupAccountLimit)
        throw new Error('CRM runtime account safety limit exceeded');
      this.subscribeToAccountChanges();
      await this.connectStartupAccounts(accounts);
      if (!this.runtimeLeaseOwned || this.shuttingDown) return false;
      this.startupLeaseDenied = false;
      if (this.startupLeaseRetry) clearTimeout(this.startupLeaseRetry);
      this.startupLeaseRetry = undefined;
      return true;
    } catch (error) {
      this.runtimeHeldByAnotherInstance = true;
      this.runtimeLeaseOwned = false;
      this.leaseLossClosing = true;
      const stopped = await stopCrmRuntimeTransports(this.accounts.values(), (id) => this.stop(id), this.temporaryConnections);
      if (stopped.some((result) => result.status === 'rejected')) throw error;
      await this.runtimeLease?.release();
      this.leaseLossClosing = false;
      throw error;
    }
  }

  private subscribeToAccountChanges() {
    if (this.notifierSubscription && !this.notifierSubscription.closed) return;
    this.notifierSubscription = this.notifier.stream.subscribe((change) => {
      void this.reconcile(change.accountId, change.workspaceId).catch(() => this.logger.warn('Telegram CRM account reconciliation failed.'));
    });
  }
  private async handleRuntimeLeaseLost() {
    if (this.shuttingDown) return;
    this.logger.error(
      'Telegram CRM runtime lease was lost; closing live MTProto connections.',
    );
    this.runtimeHeldByAnotherInstance = true;
    this.runtimeLeaseOwned = false;
    this.leaseLossClosing = true;
    this.notifierSubscription?.unsubscribe();
    const stopped = await stopCrmRuntimeTransports(this.accounts.values(), (id) => this.stop(id), this.temporaryConnections);
    if (stopped.some((result) => result.status === 'rejected')) {
      this.logger.error('Telegram CRM transport did not close; ownership recovery is disabled.');
      return;
    }
    try { await this.runtimeLease?.release(); } catch {
      this.logger.error('Telegram CRM lease cleanup failed; ownership recovery is disabled.');
      return;
    }
    this.leaseLossClosing = false;
    this.startupLeaseDenied = true;
    this.scheduleStartupLeaseRetry();
  }
  private async start(account: CrmRuntimeAccount) {
    if (this.shuttingDown || !this.runtimeLeaseOwned || this.accounts.has(account.id)) return;
    const managed: ManagedAccount = {
      account,
      generation: 1,
      abort: new AbortController(),
      queue: new CrmRuntimeQueue(
        {
          accountLimit: CRM_RUNTIME_POLICY.updateQueueLimit,
          globalLimit: CRM_RUNTIME_POLICY.globalQueueLimit,
          batchLimit: CRM_RUNTIME_POLICY.updateBatchLimit,
        },
        this.queuedCounter,
      ),
      retryAttempt: 0,
      flushing: false,
      recovering: false,
      recoveryRequested: false,
    };
    this.accounts.set(account.id, managed);
    managed.connecting = this.connect(managed).finally(() => {
      managed.connecting = undefined;
    });
    await managed.connecting;
  }
  private async connect(managed: ManagedAccount) {
    const generation = managed.generation;
    const connectionAbort = new AbortController();
    const abortConnection = () => connectionAbort.abort();
    managed.abort.signal.addEventListener('abort', abortConnection, {
      once: true,
    });
    let timeout: NodeJS.Timeout | undefined;
    try {
      const opening = this.adapter.open(
        this.sessions.credentials(managed.account),
        connectionAbort.signal,
      );
      const openingCleanup = opening.then(async (handle) => {
        if (connectionAbort.signal.aborted) await handle.close();
      }, () => undefined);
      const openings = managed.opening ? Promise.all([managed.opening, openingCleanup]).then(() => undefined) : openingCleanup;
      managed.opening = openings;
      void openings.then(() => { if (managed.opening === openings) managed.opening = undefined; }, () => undefined);
      const timedOut = new Promise<never>((_, reject) => {
        timeout = setTimeout(() => {
          connectionAbort.abort();
          reject(new Error('Telegram MTProto connection timed out'));
        }, CRM_RUNTIME_POLICY.connectTimeoutMs);
        timeout.unref?.();
      });
      const handle = await Promise.race([opening, timedOut]);
      if (timeout) clearTimeout(timeout);
      timeout = undefined;
      if (
        this.shuttingDown ||
        managed.generation !== generation ||
        this.accounts.get(managed.account.id) !== managed
      ) {
        if (connectionAbort.signal.aborted) await openingCleanup; else await handle.close();
        return;
      }
      managed.openingHandle = handle;
      const priorFolderFence = this.folderFences.get(managed.account.id);
      try {
        await priorFolderFence;
      } catch (error) {
        if (this.folderFences.get(managed.account.id) === priorFolderFence)
          this.folderFences.delete(managed.account.id);
        await closeCrmTransport(managed);
        throw error;
      }
      await this.folderRefresh?.waitForMarkers?.(managed.account.id);
      if (this.shuttingDown || !this.runtimeLeaseOwned || managed.generation !== generation || this.accounts.get(managed.account.id) !== managed) {
        if (managed.openingHandle === handle) await closeCrmTransport(managed);
        return;
      }
      managed.openingHandle = undefined;
      managed.handle = handle;
      managed.folderFence = priorFolderFence;
      const detachPrivate = handle.onUpdate(
        (update) => this.enqueue(managed, update),
        (error) => void this.connectionFailed(managed, error),
        () => !managed.connecting && !managed.recovering && !managed.flushing,
      );
      const identity = {
        workspaceId: managed.account.workspaceId,
        accountId: managed.account.id,
      };
      const detachLead = this.leadEvents?.enabled
        ? handle.leadDiscovery?.onEvent((event) =>
            this.leadEvents?.emit({ ...identity, type: 'channel', event }),
          )
        : undefined;
      managed.detach = () => {
        detachPrivate();
        detachLead?.();
        this.leadEvents?.emit({ ...identity, type: 'disconnected' });
      };
      this.leadEvents?.emit({ ...identity, type: 'connected' });
      void this.folderRefresh
        ?.resumePending(
          managed.account,
          handle,
          () =>
            this.accounts.get(managed.account.id) === managed &&
            managed.handle === handle &&
            managed.generation === generation &&
            !managed.abort.signal.aborted,
          managed.abort.signal,
        )
        .catch(() => undefined);
      await this.recover(managed);
    } catch (error) {
      if (managed.abort.signal.aborted || this.shuttingDown) return;
      await this.connectionFailed(managed, error);
    } finally {
      if (timeout) clearTimeout(timeout);
      managed.abort.signal.removeEventListener('abort', abortConnection);
    }
  }
  private async connectStartupAccounts(accounts: CrmRuntimeAccount[]) {
    for (
      let index = 0;
      index < accounts.length;
      index += CRM_RUNTIME_POLICY.connectConcurrency
    ) {
      await Promise.all(
        accounts
          .slice(index, index + CRM_RUNTIME_POLICY.connectConcurrency)
          .map((account) => this.start(account)),
      );
    }
  }
  private refreshFolders(
    managed: ManagedAccount,
    userIds?: string[],
    version?: number,
  ) {
    const handle = managed.handle;
    const generation = managed.generation;
    if (!handle) this.folderRefresh?.abandonTargeted(managed.account.id);
    if (handle)
      void this.folderRefresh
        ?.request(
          managed.account,
          handle,
          () =>
            this.accounts.get(managed.account.id) === managed &&
            managed.handle === handle &&
            managed.generation === generation &&
            !managed.abort.signal.aborted,
          managed.abort.signal,
          userIds,
          version,
        )
        .catch(() => undefined);
  }

  private enqueue(managed: ManagedAccount, update: TelegramCrmMtprotoUpdate) {
    if (!managed.handle || this.accounts.get(managed.account.id) !== managed)
      return;
    if (managed.reimporting) return; // Difference recovery will replay these updates from the saved baseline.
    const sequence = 'sequence' in update ? update.sequence : undefined;
    if (
      sequence &&
      managed.lastPts != null &&
      managed.lastPts + sequence.ptsCount !== sequence.pts
    ) {
      void this.recover(managed);
      return;
    }
    if (sequence) managed.lastPts = sequence.pts;
    if (update.type === 'folders.changed') {
      if (!update.telegramUserIds || update.telegramUserIds.length) {
        const ids = update.telegramUserIds;
        const originHandle = managed.handle;
        const originGeneration = managed.generation;
        managed.folderFence = (
          this.folderFences.get(managed.account.id) ??
          managed.folderFence ??
          Promise.resolve()
        ).then(async () => {
          const dirty = await this.folderRefresh?.markDirty(
            managed.account,
            Boolean(ids),
          );
          if (
            managed.handle !== originHandle ||
            managed.generation !== originGeneration ||
            this.accounts.get(managed.account.id) !== managed
          ) {
            this.folderRefresh?.abandonTargeted(managed.account.id);
            return;
          }
          this.refreshFolders(
            managed,
            dirty?.targeted ? ids : undefined,
            dirty?.version,
          );
        });
        this.folderFences.set(managed.account.id, managed.folderFence);
        const folderFence = managed.folderFence;
        void folderFence.then(
          () => {
            if (this.folderFences.get(managed.account.id) === folderFence)
              this.folderFences.delete(managed.account.id);
          },
          () => undefined,
        );
        void managed.folderFence.catch((error: unknown) =>
          this.connectionFailed(managed, error),
        );
      }
      return;
    }
    const queued = managed.queue.enqueue(update);
    if (queued === 'overflow') {
      void this.overflow(managed);
      return;
    }
    if (managed.recovering) return;
    if (queued === 'queued-full-batch') {
      void this.flush(managed);
    } else if (!managed.flushTimer) {
      managed.flushTimer = setTimeout(
        () => void this.flush(managed),
        CRM_RUNTIME_POLICY.updateFlushMs,
      );
      managed.flushTimer.unref?.();
    }
  }

  private async flush(managed: ManagedAccount) {
    if (managed.flushing || managed.recovering || !managed.handle) return;
    if (managed.flushTimer) clearTimeout(managed.flushTimer);
    managed.flushTimer = undefined;
    const updates = managed.queue.flush();
    if (!updates.length) return;
    managed.flushing = true;
    let recoveryNeeded = false;
    try {
      await managed.folderFence;
      const processedPts = updates.reduce((value, update) => {
        const sequence = 'sequence' in update ? update.sequence : undefined;
        return sequence ? Math.max(value, sequence.pts) : value;
      }, managed.checkpoint?.pts ?? 0);
      const processedCheckpoint = managed.checkpoint
        ? { ...managed.checkpoint, pts: processedPts }
        : undefined;
      const result = await this.batchStore.applyUpdates({
        workspaceId: managed.account.workspaceId,
        accountId: managed.account.id,
        updates: await reconcileCrmReactionHints(
          this.prisma,
          managed.account,
          managed.handle,
          updates,
        ),
        checkpoint: updates.every((update) => update.type === 'peer.activity')
          ? undefined
          : processedCheckpoint,
      });
      if (!result.needsRecovery && processedCheckpoint) {
        managed.checkpoint = processedCheckpoint;
      }
      recoveryNeeded = result.needsRecovery;
    } catch (error) {
      managed.queue.restore(updates);
      await this.connectionFailed(managed, error);
    } finally {
      managed.flushing = false;
      if (recoveryNeeded || managed.recoveryRequested) {
        managed.recoveryRequested = false;
        void this.recover(managed);
      } else if (managed.queue.length && managed.handle) {
        void this.flush(managed);
      }
    }
  }

  private async recover(managed: ManagedAccount) {
    if (managed.recovering || managed.flushing || managed.reimporting) {
      managed.recoveryRequested = true;
      return;
    }
    if (!managed.handle) return;
    managed.recovering = true;
    const generation = managed.generation;
    try {
      if (
        !managed.handle ||
        managed.generation !== generation ||
        this.accounts.get(managed.account.id) !== managed
      ) {
        return;
      }
      await managed.folderFence;
      const result = await this.recoveryService.recover({
        account: managed.account,
        handle: managed.handle,
        onNewConversations: (userIds, version) =>
          this.refreshFolders(managed, userIds, version),
        captureQueue: () => {
          if (managed.flushTimer) clearTimeout(managed.flushTimer);
          managed.flushTimer = undefined;
          return managed.queue.drain();
        },
        isCurrent: () =>
          managed.generation === generation &&
          this.accounts.get(managed.account.id) === managed &&
          Boolean(managed.handle),
      });
      if (result.outcome === 'SUCCESS') {
        managed.checkpoint = result.checkpoint;
        managed.lastPts = result.checkpoint.pts;
        managed.retryAttempt = 0;
        managed.reimportAttempt = 0;
        if (this.folderRefresh?.needsRetry(managed.account.id))
          this.refreshFolders(managed);
      } else if (result.outcome === 'REIMPORT') {
        // The snapshot and difference from its baseline supersede queued pre-reimport updates.
        managed.queue.clear();
        scheduleCrmReimport({
          managed, generation,
          initialSync: createCrmInitialSyncResolver(this.moduleRef),
          isOwned: () => !this.shuttingDown && this.accounts.get(managed.account.id) === managed,
          onRecovered: () => void this.recover(managed),
          onFailure: (error) => this.connectionFailed(managed, error),
        });
      } else {
        await closeCrmTransport(managed);
        if (result.outcome === 'RETRY') this.scheduleRetry(managed);
      }
    } catch (error) {
      await this.connectionFailed(managed, error);
    } finally {
      managed.recovering = false;
      if (!managed.reimporting && managed.recoveryRequested && managed.handle) {
        managed.recoveryRequested = false;
        void this.recover(managed);
      } else if (
        !managed.reimporting &&
        managed.queue.length &&
        managed.handle
      ) {
        void this.flush(managed);
      }
    }
  }
  private async overflow(managed: ManagedAccount) {
    await this.recoveryService.setMarker(managed.account, 'QUEUE_OVERFLOW');
    await closeCrmTransport(managed);
    this.scheduleRetry(managed);
  }

  private async connectionFailed(managed: ManagedAccount, error: unknown) {
    if (error instanceof TelegramOperatorSessionHandoff) {
      const { generation } = managed;
      await closeCrmTransport(managed).catch(() => undefined);
      await error.finished;
      if (
        this.accounts.get(managed.account.id) === managed &&
        managed.generation === generation
      )
        this.scheduleRetry(managed);
      return;
    }
    if (isRevokedTelegramSessionError(error)) {
      const telegramErrorCode =
        telegramRevokedSessionErrorCode(error) ?? 'SESSION_REVOKED';
      this.logger.warn(
        `Telegram MTProto session revoked for account=${managed.account.id}: ${telegramErrorCode}`,
      );
      const transition =
        await this.prisma.telegramUserAccountIntegration.updateMany({
          where: {
            id: managed.account.id,
            workspaceId: managed.account.workspaceId,
            status: TelegramUserAccountStatus.connected,
          },
          data: {
            status: TelegramUserAccountStatus.error,
            lastErrorMessage: `Telegram session was revoked (${telegramErrorCode})`,
          },
        });
      if (transition.count) {
        await this.notifyReauthenticationRequired(managed.account);
      }
      await this.stop(managed.account.id);
      await this.recoveryService.writeFailure(
        managed.account,
        telegramErrorCode,
        error,
      );
      this.notifier.wake({
        workspaceId: managed.account.workspaceId,
        accountId: managed.account.id,
        reason: 'revoked',
      });
      return;
    }
    await closeCrmTransport(managed);
    const wasExhausted = managed.retryAttempt >= 9;
    managed.retryAttempt = Math.min(managed.retryAttempt + 1, 9);
    if (!wasExhausted && managed.retryAttempt === 9) {
      try {
        await this.recoveryService.writeFailure(
          managed.account,
          'RETRY_EXHAUSTED',
          error,
        );
      } catch {
        this.logger.warn(
          'Could not persist CRM retry failure; retrying anyway.',
        );
      }
    }
    this.scheduleRetry(managed);
  }

  private notifyReauthenticationRequired(account: CrmRuntimeAccount) {
    return notifyCrmReauthentication(
      this.prisma,
      this.notifications,
      this.notificationPublisher,
      account,
    );
  }
  private reconcileRevokedAccountNotifications() {
    return reconcileCrmRevokedNotifications(
      this.prisma,
      this.notifications,
      this.notificationPublisher,
      (account) => this.notifyReauthenticationRequired(account),
    );
  }

  private scheduleRetry(managed: ManagedAccount) {
    if (managed.retryTimer || this.shuttingDown) return;
    const cap = Math.min(300_000, 1_000 * 2 ** managed.retryAttempt);
    const delay =
      managed.retryAttempt >= 9
        ? 150_000 + Math.floor(Math.random() * 150_000)
        : Math.floor(Math.random() * cap);
    managed.retryTimer = setTimeout(() => {
      managed.retryTimer = undefined;
      if (!this.accounts.has(managed.account.id)) return;
      managed.abort = new AbortController();
      managed.reimporting = false;
      managed.generation += 1;
      managed.connecting = this.connect(managed).finally(() => {
        managed.connecting = undefined;
      });
    }, delay);
    managed.retryTimer.unref?.();
  }

  private async stop(accountId: string) {
    const managed = this.accounts.get(accountId);
    if (!managed) return;
    this.accounts.delete(accountId);
    managed.generation += 1;
    managed.abort.abort();
    if (managed.flushTimer) clearTimeout(managed.flushTimer);
    if (managed.retryTimer) clearTimeout(managed.retryTimer);
    managed.queue.clear();
    await closeCrmTransport(managed);
  }
}
