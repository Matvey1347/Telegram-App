import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  OnApplicationShutdown,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { WorkspaceRole } from '@prisma/client';
import type {
  ScheduledTaskListResponse,
  ScheduledTaskSchedule,
  ScheduledTaskView,
  UpdateScheduledTaskPayload,
} from '@telegram-system/shared';
import { sanitizeOperationalError } from '../../../common/security/operational-error';
import { PrismaService } from '../../../prisma/prisma.service';
import { computeNextRunAt, normalizeSchedule } from './schedule-utils';
import { ScheduledTaskRegistryService } from './scheduled-task-registry.service';
import {
  ScheduledTaskRunnerService,
  type RunShape,
  type ScheduledConfig,
  toRunSummary,
} from './scheduled-task-runner.service';
import type { ScheduledTaskDefinition } from './scheduled-task.types';
import { DueTaskSchedule, isPublicationDueKey } from './due-task-schedule';
import { ScheduledTaskAutomaticEligibility } from './scheduled-task-automatic-eligibility';
import { scheduledTaskWakeNotifier } from '../../../common/scheduled-task-wake-notifier';
import { ScheduledTaskWakeTimer } from './scheduled-task-wake-timer';
import { ScheduledTaskDomainDueResolverService } from './scheduled-task-domain-due-resolver.service';
import { isLocalTelegramBotRuntime } from '../../../config/deployment-config';

const SCHEDULER_RECOVERY_BACKOFF_MS = 30_000;
// Both drains run concurrently within the supervisor shutdown budget.
const SHUTDOWN_WAIT_MS = 20_000;

const MAX_LIVE_MAINTENANCE = 2;

@Injectable()
export class ScheduledTasksService
  implements OnModuleInit, OnApplicationShutdown
{
  private readonly logger = new Logger(ScheduledTasksService.name);
  private readonly automaticEligibility: ScheduledTaskAutomaticEligibility;
  private readonly dueSchedule: DueTaskSchedule;
  private readonly wakeTimer: ScheduledTaskWakeTimer;
  private readonly inFlight = new Set<string>();
  private readonly failedDueRefreshes = new Map<string, boolean>();
  private readonly reportedUnknownKeys = new Set<string>();
  private readonly maintenanceQueue: Array<() => void> = [];
  private maintenanceBusy = false;
  /** Maintenance works still running, including ones already handed off. */
  private maintenanceLive = 0;
  private maintenanceHandoff?: () => void;
  private readonly running = new Set<Promise<void>>();
  private shuttingDown = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ScheduledTaskRegistryService,
    private readonly runner: ScheduledTaskRunnerService,
    domainDueResolver: ScheduledTaskDomainDueResolverService,
  ) {
    this.automaticEligibility = new ScheduledTaskAutomaticEligibility(prisma);
    this.dueSchedule = new DueTaskSchedule(prisma, domainDueResolver);
    this.wakeTimer = new ScheduledTaskWakeTimer(
      prisma,
      () => this.tick(),
      (error) =>
        this.logger.warn(
          `Scheduled task wake failed: ${sanitizeOperationalError(error)}`,
        ),
      () => [...this.inFlight],
      () => this.registry.definitions().map((definition) => definition.key),
    );
  }

  async onModuleInit() {
    // `pnpm dev:local-bot` may intentionally use the shared development
    // database to exercise local bot webhooks. Do not let that API process
    // claim automatic jobs as well: they can use persisted MTProto sessions
    // from a second host and cause Telegram to revoke their auth key.
    if (isLocalTelegramBotRuntime()) {
      this.logger.log(
        'Automatic scheduled tasks are disabled in the LOCAL bot runtime',
      );
      return;
    }
    // Arm from the persisted deadlines before any other startup work, so
    // nothing at startup can delay the first publication wake.
    await this.rearmWake();
    scheduledTaskWakeNotifier.on('changed', this.onDueWorkChanged);
    void this.runStartupMaintenance();
  }

  /** A step slower than this no longer holds back the next startup step. */
  startupStepLimitMs = 60_000;

  /**
   * Startup maintenance runs in the background, one step at a time, so it
   * holds at most a few pool connections and never the publication wake.
   * Publication deadlines are refreshed first; analytics recovery runs last.
   */
  private runStartupMaintenance() {
    const dueKeys = this.registry
      .definitions()
      .filter((definition) => definition.dueDriven)
      .map((definition) => definition.key);
    // Every deadline lane starts on its own: a stalled lane never delays
    // another. Publication lanes start at once and create their config if
    // it is missing; maintenance lanes, system defaults and recovery share
    // the bounded maintenance slot. A failure is retried by the recovery wake.
    for (const key of dueKeys) {
      void this.startupStep(
        `due deadline ${key}`,
        this.refreshDueDrivenTask(key),
      );
    }
    void this.startupStep(
      'system task defaults',
      this.retryMaintenance('system task defaults', () =>
        this.materializeSystemDefaults(),
      ),
    );
    void this.startupStep(
      'automatic task recovery',
      this.retryMaintenance('automatic task recovery', () =>
        this.automaticEligibility.recover(),
      ),
    );
  }

  /** Delay before a failed startup maintenance step is attempted again. */
  startupRetryMs = 60_000;

  /**
   * Runs a maintenance step in the slot. A transient failure is retried with
   * a fixed delay until it succeeds or the service shuts down, so missing
   * defaults or auto-disarmed workspaces never wait for another restart.
   */
  private async retryMaintenance(name: string, work: () => Promise<unknown>) {
    try {
      return await this.withMaintenanceSlot(work);
    } catch (error) {
      if (this.shuttingDown) return;
      this.logger.warn(
        `Startup ${name} will retry in ${this.startupRetryMs} ms: ${sanitizeOperationalError(error)}`,
      );
      const timer = setTimeout(() => {
        void this.startupStep(name, this.retryMaintenance(name, work));
      }, this.startupRetryMs);
      timer.unref?.();
      throw error;
    }
  }

  /**
   * Maintenance database work runs one at a time so it can never take the
   * pool from publication. A holder slower than the step limit hands the
   * slot on (and keeps running), so one stalled lane cannot block the rest.
   */
  private async withMaintenanceSlot<T>(
    work: () => Promise<T>,
    // A deadline refresh after a draining occurrence must still run: its
    // runner already cleared nextScheduledRunAt, so dropping it leaves the
    // lane dormant for the replacement process.
    allowDuringShutdown = false,
  ) {
    if (this.maintenanceBusy) {
      const turn = new Promise<void>((resolve) =>
        this.maintenanceQueue.push(resolve),
      );
      this.maintenanceHandoff?.();
      await turn;
    }
    if (this.shuttingDown && !allowDuringShutdown) {
      // Pass the baton on, but never start new database work after shutdown.
      const next = this.maintenanceQueue.shift();
      if (next) next();
      else this.maintenanceBusy = false;
      throw new Error('Scheduler is shutting down');
    }
    this.maintenanceBusy = true;
    let released = false;
    let timer: NodeJS.Timeout | undefined;
    const release = () => {
      if (released) return;
      released = true;
      if (timer) clearTimeout(timer);
      if (this.maintenanceHandoff === armHandoff) {
        this.maintenanceHandoff = undefined;
      }
      const next = this.maintenanceQueue.shift();
      if (next) next();
      else this.maintenanceBusy = false;
    };
    // Only a holder that keeps others waiting gets a hand-off deadline.
    const armHandoff = () => {
      if (released || timer) return;
      timer = setTimeout(() => {
        timer = undefined;
        // A stalled work already handed off keeps its connection; never admit
        // more than two live maintenance works, so the pool bound holds.
        if (this.maintenanceLive >= MAX_LIVE_MAINTENANCE) armHandoff();
        else release();
      }, this.startupStepLimitMs);
      timer.unref?.();
    };
    this.maintenanceHandoff = armHandoff;
    if (this.maintenanceQueue.length) armHandoff();
    this.maintenanceLive += 1;
    try {
      return await work();
    } finally {
      this.maintenanceLive -= 1;
      release();
    }
  }

  /**
   * Waits for a step up to the limit. However late it settles, its outcome
   * is logged once and the wake is re-armed; the step is never restarted.
   */
  private async startupStep(name: string, work: Promise<unknown>) {
    let late = false;
    let timer: NodeJS.Timeout | undefined;
    const settled = work
      .then(
        () => {
          if (late) this.logger.log(`Startup ${name} finished late.`);
        },
        (error) =>
          this.logger.warn(
            `Startup ${name} failed${late ? ' after its time limit' : ''}: ${sanitizeOperationalError(error)}`,
          ),
      )
      .then(() => this.rearmWake());
    const limit = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        late = true;
        this.logger.warn(
          `Startup ${name} is still running after ${this.startupStepLimitMs} ms; continuing without it.`,
        );
        resolve();
      }, this.startupStepLimitMs);
      timer.unref?.();
    });
    await Promise.race([settled, limit]);
    clearTimeout(timer);
  }

  private async rearmWake() {
    if (this.shuttingDown) return;
    try {
      await this.scheduleNextWake();
    } catch {
      this.armRecoveryWake();
    }
  }

  /**
   * Called by the composition root before Prisma disconnects. Running tasks
   * get a bounded window to finish and clear their own claims.
   */
  async drainForShutdown() {
    this.stop();
    let giveUp: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.allSettled([...this.running]),
      new Promise((resolve) => {
        giveUp = setTimeout(resolve, SHUTDOWN_WAIT_MS);
      }),
    ]);
    clearTimeout(giveUp);
    if (this.running.size) {
      // Never hand back a live occurrence: the next owner would run it twice.
      // It keeps its claim; the TTL (or its own completion) clears it.
      this.logger.warn(
        `SCHEDULED_TASK_SHUTDOWN_TIMEOUT ${this.running.size} still running`,
      );
    }
  }

  onApplicationShutdown() {
    this.stop();
  }

  private stop() {
    this.shuttingDown = true;
    this.wakeTimer.destroy();
    scheduledTaskWakeNotifier.off('changed', this.onDueWorkChanged);
  }

  // Due-driven: an empty system never polls Postgres.
  async tick() {
    if (this.shuttingDown || isLocalTelegramBotRuntime()) return;
    try {
      const now = new Date();
      const configs = await this.prisma.scheduledTaskConfig.findMany({
        where: {
          id: { notIn: [...this.inFlight] },
          enabled: true,
          nextScheduledRunAt: { lte: now },
          OR: [
            { scheduledClaimExpiresAt: null },
            { scheduledClaimExpiresAt: { lt: now } },
          ],
        },
        orderBy: [{ nextScheduledRunAt: 'asc' }, { taskKey: 'asc' }],
      });
      if (this.shuttingDown) return;
      for (const config of configs) {
        const definition = this.registry.get(config.taskKey);
        if (!definition) {
          this.reportUnknownTaskKey(config.taskKey);
          continue;
        }
        if (!config.nextScheduledRunAt || this.inFlight.has(config.id))
          continue;
        // Keep the durable runner/lease until real completion. An unrelated
        // blocked task must never hold the timer for the next publication.
        this.inFlight.add(config.id);
        const done = this.runIndependentOccurrence(definition, config).finally(
          () => this.running.delete(done),
        );
        this.running.add(done);
      }
      await this.scheduleNextWake();
    } catch (error) {
      this.armRecoveryWake();
      throw error;
    }
  }

  private async runIndependentOccurrence(
    definition: ScheduledTaskDefinition,
    config: ScheduledConfig,
  ) {
    try {
      await this.runner.executeScheduledOccurrence(definition, config);
    } catch (error) {
      this.logger.warn(
        `Scheduled task ${config.taskKey} failed: ${sanitizeOperationalError(error)}`,
      );
    } finally {
      // Refresh before removing the local exclusion, so a completion signal
      // cannot re-dispatch the stale occurrence between these operations.
      try {
        if (definition.dueDriven)
          await this.refreshDueDrivenTask(config.taskKey, true);
      } catch (error) {
        this.logger.warn(
          `Could not refresh ${config.taskKey}: ${sanitizeOperationalError(error)}`,
        );
      }
      this.inFlight.delete(config.id);
      if (!this.shuttingDown) {
        try {
          await this.scheduleNextWake();
        } catch {
          this.armRecoveryWake();
        }
      }
    }
  }

  async listForMembership(
    membership: Membership,
  ): Promise<ScheduledTaskListResponse> {
    await this.materializeWorkspaceDefaults(membership.workspaceId);
    const configs = await this.prisma.scheduledTaskConfig.findMany({
      where: { workspaceId: membership.workspaceId },
      orderBy: [{ scope: 'asc' }, { taskKey: 'asc' }],
    });
    const items = await Promise.all(
      configs.map(async (config) => {
        const definition = this.registry.get(config.taskKey);
        if (!definition) return null;
        const lastRun = await this.lastRun(config.taskKey, config.workspaceId);
        return this.toView(definition, config, lastRun, membership.role);
      }),
    );
    return {
      items: items.filter((item): item is ScheduledTaskView => Boolean(item)),
    };
  }

  async updateForMembership(
    membership: Membership,
    taskKey: string,
    payload: UpdateScheduledTaskPayload,
  ) {
    if (!this.isWorkspaceAdmin(membership.role)) {
      throw new ForbiddenException('Insufficient workspace role');
    }
    await this.materializeWorkspaceDefaults(membership.workspaceId);
    const definition = this.requireDefinition(taskKey);
    if (definition.scope !== 'WORKSPACE_OPERATION') {
      throw new ForbiddenException(
        'System maintenance tasks cannot be modified from workspace settings',
      );
    }
    if (!definition.scheduleEditable && payload.schedule) {
      throw new ForbiddenException('This task schedule is read-only');
    }
    if (payload.enabled && definition.isAvailable?.() === false) {
      throw new ForbiddenException(
        'This task is switched off for this deployment',
      );
    }
    const config = await this.configFor(definition, membership.workspaceId);
    const changesCadence =
      payload.schedule !== undefined ||
      (payload.enabled !== undefined && payload.enabled !== config.enabled);
    let schedule = config.schedule as ScheduledTaskSchedule;
    if (payload.schedule) {
      try {
        schedule = this.validateScheduleForDefinition(
          definition,
          payload.schedule,
        );
      } catch (error) {
        throw new BadRequestException(
          error instanceof Error ? error.message : 'Invalid schedule',
        );
      }
    }
    const enabled = payload.enabled ?? config.enabled;
    const data: Record<string, unknown> = {};
    if (payload.enabled !== undefined) data.enabled = enabled;
    if (payload.enabled !== undefined) data.autoDisarmed = false;
    if (payload.schedule) data.schedule = schedule;
    if (changesCadence) {
      data.nextScheduledRunAt = enabled
        ? computeNextRunAt(schedule, new Date())
        : null;
      data.scheduledClaimOwner = null;
      data.scheduledClaimExpiresAt = null;
    }
    if (payload.notifications) {
      if (!definition.notificationSupported) {
        throw new ForbiddenException(
          'This task does not support notifications',
        );
      }
      data.notifyOnSuccess = payload.notifications.notifyOnSuccess;
      data.notifyOnFailure = payload.notifications.notifyOnFailure;
      data.notificationChannel = payload.notifications.channel;
    }
    let updated: ScheduledConfig;
    if (changesCadence) {
      const now = new Date();
      const changed = await this.prisma.scheduledTaskConfig.updateMany({
        where: {
          id: config.id,
          updatedAt: config.updatedAt,
          OR: [
            { scheduledClaimExpiresAt: null },
            { scheduledClaimExpiresAt: { lt: now } },
          ],
        },
        data,
      });
      if (changed.count !== 1) {
        throw new ConflictException(
          'Scheduled task changed or started running; reload and try again',
        );
      }
      updated = await this.configFor(definition, membership.workspaceId);
    } else {
      updated = await this.prisma.scheduledTaskConfig.update({
        where: { id: config.id },
        data,
      });
    }
    const lastRun = await this.lastRun(taskKey, membership.workspaceId);
    await this.scheduleNextWake();
    return this.toView(definition, updated, lastRun, membership.role);
  }

  async runNowForMembership(membership: Membership, taskKey: string) {
    if (!this.isWorkspaceAdmin(membership.role)) {
      throw new ForbiddenException('Insufficient workspace role');
    }
    await this.materializeWorkspaceDefaults(membership.workspaceId);
    const definition = this.requireDefinition(taskKey);
    if (definition.scope !== 'WORKSPACE_OPERATION') {
      throw new ForbiddenException(
        'System maintenance tasks cannot be run from workspace settings',
      );
    }
    if (definition.isAvailable?.() === false) {
      throw new ForbiddenException(
        'This task is switched off for this deployment',
      );
    }
    const config = await this.configFor(definition, membership.workspaceId);
    return this.runner.executeManual(definition, config);
  }

  async runsForMembership(membership: Membership, taskKey: string, limit = 20) {
    const safeLimit = Math.max(1, Math.min(100, limit));
    return (
      await this.prisma.scheduledTaskRun.findMany({
        where: { taskKey, workspaceId: membership.workspaceId },
        orderBy: { startedAt: 'desc' },
        take: safeLimit,
      })
    ).map(toRunSummary);
  }

  private readonly onDueWorkChanged = (taskKey: string) => {
    if (this.shuttingDown) return;
    if (taskKey.startsWith('workspace-auto-sync:')) {
      const workspaceId = taskKey.slice('workspace-auto-sync:'.length);
      void this.materializeWorkspaceDefaults(workspaceId)
        .then(() => this.scheduleNextWake())
        .catch((error) => {
          this.logger.warn(
            `Could not refresh Auto Sync: ${sanitizeOperationalError(error)}`,
          );
          this.armRecoveryWake();
        });
      return;
    }
    if (!this.registry.get(taskKey)?.dueDriven) return;
    const keys =
      taskKey === 'telegram.managed_posts.reconcile_due'
        ? [taskKey, 'telegram.managed_posts.publish_due']
        : taskKey === 'mutual_promotion.lifecycle'
          ? [taskKey, 'mutual_promotion.publish_due']
          : [taskKey];
    for (const key of keys) {
      void this.refreshDueDrivenTask(key)
        .then(() => this.scheduleNextWake())
        .catch((error) => {
          this.logger.warn(
            `Could not rearm ${key}: ${sanitizeOperationalError(error)}`,
          );
          this.armRecoveryWake();
        });
    }
  };

  private async materializeSystemDefaults() {
    const definitions = this.registry.definitions();
    for (const definition of definitions) {
      if (definition.scope === 'SYSTEM_MAINTENANCE') {
        await this.upsertDefault(definition, null, 'Europe/Warsaw');
      }
    }
  }

  private async materializeWorkspaceDefaults(workspaceId: string) {
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true, timezone: true },
    });
    if (!workspace) return;
    for (const definition of this.registry.definitions()) {
      if (definition.scope === 'WORKSPACE_OPERATION') {
        await this.upsertDefault(definition, workspace.id, workspace.timezone);
      }
    }
    await this.automaticEligibility.refreshWorkspace(workspace.id);
  }

  private async refreshDueDrivenTask(taskKey: string, attempted = false) {
    if (!isPublicationDueKey(taskKey)) {
      return this.withMaintenanceSlot(
        () => this.refreshDueDeadline(taskKey, attempted),
        true,
      );
    }
    return this.refreshDueDeadline(taskKey, attempted);
  }

  private async refreshDueDeadline(taskKey: string, attempted: boolean) {
    try {
      if (await this.dueSchedule.refresh(taskKey, attempted)) return;
      // No enabled config: a due deadline must not depend on the other system
      // defaults, so create just this task's config and schedule it.
      const definition = this.registry.get(taskKey);
      if (definition?.scope !== 'SYSTEM_MAINTENANCE') return;
      await this.upsertDefault(definition, null, 'Europe/Warsaw');
      await this.dueSchedule.refresh(taskKey, attempted);
    } catch (error) {
      this.failedDueRefreshes.set(
        taskKey,
        attempted || Boolean(this.failedDueRefreshes.get(taskKey)),
      );
      this.armRecoveryWake();
      throw error;
    }
  }
  private reportUnknownTaskKey(taskKey: string) {
    if (this.reportedUnknownKeys.has(taskKey)) return;
    this.reportedUnknownKeys.add(taskKey);
    this.logger.warn(
      `Skipping scheduled task configs with unknown key ${taskKey}: this build does not run them or wake for them.`,
    );
  }

  private async scheduleNextWake() {
    if (this.shuttingDown || isLocalTelegramBotRuntime()) return;
    await this.wakeTimer.scheduleNext();
  }
  private armRecoveryWake() {
    if (this.shuttingDown || isLocalTelegramBotRuntime()) return;
    this.wakeTimer.armRecovery(SCHEDULER_RECOVERY_BACKOFF_MS, async () => {
      if (this.shuttingDown) return;
      const pending = [...this.failedDueRefreshes];
      this.failedDueRefreshes.clear();
      // Retry the failed domain resolution, not just the scheduler query:
      // advancement may already have removed the persisted occurrence.
      // Each successful resolution may have restored a previously NULL
      // deadline. Rearm it independently of slower sibling resolutions.
      const refreshes = pending.map(async ([key, attempted]) => {
        await this.refreshDueDrivenTask(key, attempted);
        try {
          await this.scheduleNextWake();
        } catch {
          this.armRecoveryWake();
        }
      });
      await Promise.allSettled([this.tick(), ...refreshes]);
    });
  }

  private async upsertDefault(
    definition: ScheduledTaskDefinition,
    workspaceId: string | null,
    timezone: string,
  ) {
    const lockKey = lockKeyFor(definition.key, workspaceId);
    const schedule = scheduleWithTimezone(definition.defaultSchedule, timezone);
    const now = new Date();
    // A gated task is created disarmed; eligibility arms it once available.
    const available = definition.isAvailable?.() ?? true;
    await this.prisma.scheduledTaskConfig.upsert({
      where: { lockKey },
      create: {
        workspaceId,
        taskKey: definition.key,
        scope: definition.scope,
        lockKey,
        enabled: available,
        autoDisarmed: !available,
        schedule,
        notificationChannel: 'SYSTEM_TELEGRAM_BOT',
        notifyOnSuccess: false,
        notifyOnFailure: false,
        nextScheduledRunAt:
          definition.dueDriven || !available
            ? null
            : computeNextRunAt(schedule, now),
      },
      update: {},
    });
  }

  private requireDefinition(taskKey: string) {
    const definition = this.registry.get(taskKey);
    if (!definition) throw new NotFoundException('Scheduled task not found');
    return definition;
  }

  private async configFor(
    definition: ScheduledTaskDefinition,
    workspaceId: string | null,
  ) {
    const config = await this.prisma.scheduledTaskConfig.findUnique({
      where: { lockKey: lockKeyFor(definition.key, workspaceId) },
    });
    if (!config) throw new NotFoundException('Scheduled task config not found');
    return config;
  }

  private validateScheduleForDefinition(
    definition: ScheduledTaskDefinition,
    schedule: ScheduledTaskSchedule,
  ) {
    const normalized = normalizeSchedule(schedule);
    if (!definition.supportedFrequencies.includes(normalized.frequency)) {
      throw new BadRequestException('Unsupported frequency for this task');
    }
    return normalized;
  }

  private async lastRun(taskKey: string, workspaceId: string | null) {
    return this.prisma.scheduledTaskRun.findFirst({
      where: { taskKey, workspaceId },
      orderBy: { startedAt: 'desc' },
    });
  }

  private toView(
    definition: ScheduledTaskDefinition,
    config: ScheduledConfig,
    lastRun: RunShape | null,
    role: WorkspaceRole,
  ): ScheduledTaskView {
    const canEdit =
      definition.scope === 'WORKSPACE_OPERATION' &&
      definition.scheduleEditable &&
      this.isWorkspaceAdmin(role);
    return {
      key: definition.key,
      name: definition.name,
      description: definition.description,
      scope: definition.scope,
      scheduleEditable: definition.scheduleEditable,
      supportedFrequencies: definition.supportedFrequencies,
      notificationSupported: definition.notificationSupported,
      defaultSchedule: definition.defaultSchedule,
      group: definition.group ?? null,
      workspaceId: config.workspaceId,
      enabled: config.enabled,
      schedule: config.schedule as ScheduledTaskSchedule,
      notifications: {
        notifyOnSuccess: config.notifyOnSuccess,
        notifyOnFailure: config.notifyOnFailure,
        channel: config.notificationChannel,
      },
      notificationState: !definition.notificationSupported
        ? 'NOT_SUPPORTED'
        : config.notifyOnSuccess || config.notifyOnFailure
          ? 'ENABLED'
          : 'DISABLED',
      lastRun: lastRun ? toRunSummary(lastRun) : null,
      nextRunAt:
        config.enabled && config.nextScheduledRunAt
          ? config.nextScheduledRunAt.toISOString()
          : null,
      canRunNow:
        definition.scope === 'WORKSPACE_OPERATION' &&
        this.isWorkspaceAdmin(role),
      canEdit,
    };
  }

  private isWorkspaceAdmin(role: WorkspaceRole) {
    return role === WorkspaceRole.owner || role === WorkspaceRole.admin;
  }
}

type Membership = { workspaceId: string; role: WorkspaceRole };

function lockKeyFor(taskKey: string, workspaceId: string | null) {
  return workspaceId
    ? `${taskKey}:workspace:${workspaceId}`
    : `${taskKey}:system`;
}

function scheduleWithTimezone(
  schedule: ScheduledTaskSchedule,
  timezone: string,
): ScheduledTaskSchedule {
  return { ...schedule, timezone };
}
