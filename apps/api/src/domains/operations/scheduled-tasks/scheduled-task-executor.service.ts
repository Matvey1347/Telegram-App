import { TelegramAiPostingAutopilotRetentionService } from '../../telegram/telegram-channels/telegram-ai-posting-autopilot-retention.service';
import { AgentRuntimeService } from '../agents/agent-runtime.service';
import { TelegramAiPostingAutopilotService } from '../../telegram/telegram-channels/telegram-ai-posting-autopilot.service';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { TelegramCrmChatReceipts } from '../../telegram/telegram-crm/telegram-crm-chat-receipts.service';
import { WorkspaceJobRetentionService } from '../workspace-jobs/workspace-job-retention.service';
import { TelegramLeadRetentionService } from '../../telegram/telegram-crm/lead-discovery/lead-retention.service';
import { TelegramCrmAiDraftRetentionService } from '../../telegram/telegram-crm/telegram-crm-ai-draft-retention.service';
import { AiUsageRetentionService } from '../ai/ai-usage-retention.service';
import { Injectable } from '@nestjs/common';
import { sanitizeOperationalError, sanitizeStoredFailureReason } from '../../../common/security/operational-error';
import { TelegramChannelRemindersDueService } from '../../telegram/telegram-channels/telegram-channel-reminders-due.service';
import { TelegramChannelPublicationCheckDueService } from '../../telegram/telegram-channels/telegram-channel-publication-check-due.service';
import { ModuleRef } from '@nestjs/core';
import { ApplicationLogsService } from '../application-logs/application-logs.service';
import { CurrenciesService } from '../../finance/currencies/currencies.service';
import { TelegramAdSalesService } from '../../telegram/telegram-ad-sales/telegram-ad-sales.service';
import { TelegramAdPlacementLifecycleService } from '../../telegram/telegram-ad-sales/telegram-ad-placement-lifecycle.service';
import { OperationalHistoryRetentionService } from '../../telegram/telegram-bots/core/operational-history-retention.service';
import { DailyAnalyticsSyncService } from '../../telegram/telegram-sync/daily-analytics-sync.service';
import { TelegramWorkspaceFullSyncService } from '../../telegram/telegram-sync/telegram-workspace-full-sync.service';
import { TelegramWorkspaceSyncTasksService } from '../../telegram/telegram-sync/telegram-workspace-sync-tasks.service';
import { TelegramInviteLinksAutoSyncService } from '../../telegram/telegram-sync/telegram-invite-links-auto-sync.service';
import { TelegramEndingLinkCheckService } from '../../telegram/telegram-channels/telegram-ending-link-check.service';
import { TelegramPublisherRightsPrecheckService } from '../../telegram/telegram-channels/telegram-publisher-rights-precheck.service';
import { TelegramOverduePostAlertService } from '../../telegram/telegram-channels/telegram-overdue-post-alert.service';
import { TelegramManagedPostReconciliationService } from '../../telegram/telegram-channels/telegram-managed-post-reconciliation.service';
import type {
  ScheduledTaskExecutionContext,
  ScheduledTaskExecutionResult,
} from './scheduled-task.types';
import { OperationsNotificationDueService } from '../notifications/operations-notification-due.service';
import { TelegramCrmInitialSyncService } from '../../telegram/telegram-crm/telegram-crm-initial-sync.service';
import { MutualPromotionLifecycleService } from '../../growth/mutual-promotion-folders/mutual-promotion-lifecycle.service';
import { TelegramPostBatchLifecycleService } from '../../telegram/telegram-channels/telegram-post-batch-lifecycle.service';
import { CrossPromotionPlanLifecycleService } from '../../growth/cross-promotion-plans/cross-promotion-plan-lifecycle.service';

@Injectable()
export class ScheduledTaskExecutorService {
  constructor(private readonly moduleRef: ModuleRef) {}

  readonly executors = {
    'agents.run_due': async () => {
      const result = await this.moduleRef
        .get(AgentRuntimeService, { strict: false })
        .processDue();
      return { summary: `Checked ${result.agents} due agents, ran ${result.runs} times.`, skipped: result.agents === 0 };
    },
    'telegram.ai_posting.autopilot': async () => {
      const autopilot = await this.moduleRef.resolve(TelegramAiPostingAutopilotService, undefined, { strict: false });
      const result = await autopilot.processDueBatch();
      return { summary: `Processed ${result.processed} AI Posting channels; ${result.failed} failed.`, details: result };
    },
    'telegram.managed_posts.publish_due': async () => {
      const result = await (
        await this.telegramManagedPostReconciliationService()
      ).publishDueLocallyScheduledManagedPosts();
      // Rearm the overdue report only after a run that already was due.
      notifyScheduledTaskDueWorkChanged('telegram.managed_posts.overdue_alert');
      if (result.published > 0) {
        notifyScheduledTaskDueWorkChanged(
          'telegram.managed_posts.reconcile_due',
        );
        notifyScheduledTaskDueWorkChanged('telegram_ad_sales.due_deletions');
      }
      return {
        summary: `Dispatched ${result.published} locally scheduled posts; ${result.failed} failed.`,
      };
    },
    'telegram.managed_posts.reconcile_due': async () => {
      const result = await (
        await this.telegramManagedPostReconciliationService()
      ).reconcileAllDueManagedPosts();
      // Native Telegram scheduling changes the managed-post identity first.
      // Reconcile the dependent ad-sale placement in the same due wake so its
      // publication confirmation is not deferred until an unrelated action.
      const lifecycle = await this.moduleRef.resolve(
        TelegramAdPlacementLifecycleService,
        undefined,
        { strict: false },
      );
      const lifecycleResult = await lifecycle.reconcilePublishedPlacements();
      const publicationChanged =
        result.localDelivery.published > 0 || result.verified > 0;
      let mutualResult = { reconciled: 0 };
      let directResult = { processed: 0 };
      if (publicationChanged) {
        // Re-run only after an observed managed-post publication. This keeps
        // confirmations immediate for fan-out plans without introducing an
        // idle polling query for every workspace or channel.
        [mutualResult, directResult] = await Promise.all([
          this.mutualPromotionLifecycleService().then((service) =>
            service.reconcilePublishedDeliveries(),
          ),
          this.moduleRef
            .resolve<CrossPromotionPlanLifecycleService>(
              CrossPromotionPlanLifecycleService,
              undefined,
              { strict: false },
            )
            .then((service) => service.processDueActions()),
        ]);
      }
      return {
        summary: `Published ${result.localDelivery.published} locally scheduled managed posts; ${result.localDelivery.failed} failed. Checked ${result.checked} identities; verified ${result.verified}, missing ${result.missing}. Reconciled ${lifecycleResult.reconciled} ad placements, ${mutualResult.reconciled} mutual-promotion deliveries, and ${directResult.processed} direct-promotion plans. Deleted ${result.autoDeletion.deleted} posts whose lifetime elapsed.`,
      };
    },
    'telegram.managed_posts.overdue_alert': async () => {
      const service = await this.moduleRef.resolve(
        TelegramOverduePostAlertService,
        undefined,
        { strict: false },
      );
      const { checked, sent, failed } = await service.processOverdue();
      return {
        summary: `Checked ${checked} overdue posts; reported ${sent}, ${failed} not delivered.`,
        skipped: checked === 0,
      };
    },
    'telegram.managed_posts.rights_precheck': async () => {
      const precheck = await this.moduleRef.resolve(
        TelegramPublisherRightsPrecheckService,
        undefined,
        { strict: false },
      );
      const { checked, warned } = await precheck.processUpcoming();
      return {
        summary: `Checked bot rights of ${checked} channels, warned ${warned}.`,
        skipped: checked === 0,
      };
    },
    'telegram.channels.full_sync': (context: ScheduledTaskExecutionContext) =>
      this.fullSyncService().then(async (service) => {
        const workspaceId = this.requireWorkspace(context);
        const result = await service.syncWorkspace({
          workspaceId,
          actor: {
            type: 'SCHEDULED_TASK',
            nightly: context.trigger === 'SCHEDULE',
          },
        });
        // The daily sync refreshes channel access; re-evaluate the tasks
        // armed by it (such as invite-link discovery) once a day.
        notifyScheduledTaskDueWorkChanged(`workspace-auto-sync:${workspaceId}`);
        // Fails open: a dead link in a post ending is only a warning.
        const endingLinks = await this.moduleRef.resolve(
          TelegramEndingLinkCheckService,
          undefined,
          { strict: false },
        );
        await endingLinks.checkWorkspace(workspaceId);
        const failures = result.failures.map((failure) => ({
          ...failure,
          reason: sanitizeStoredFailureReason(failure.reason),
        }));
        const summary = [result.summary, ...failures.map(({ channelId, reason }) =>
          `${sanitizeOperationalError(channelId)}: ${reason}`,
        )].join(' | ');
        return {
          summary,
          details: { ...result, failures },
          ...(!result.successful && result.channelsWithErrors
            ? { failureReason: summary }
            : {}),
        };
      }),
    'telegram.invite_links.sync': (context: ScheduledTaskExecutionContext) =>
      this.moduleRef
        .resolve(TelegramInviteLinksAutoSyncService, undefined, {
          strict: false,
        })
        .then((service) =>
          service.syncWorkspace(this.requireWorkspace(context)),
        ),
    'telegram.post_metrics.sync': (context: ScheduledTaskExecutionContext) =>
      this.telegramWorkspaceSyncTasks().then((service) =>
        service.syncPostMetricsForWorkspace(this.requireWorkspace(context)),
      ),
    'telegram.broadcast_stats.sync': (context: ScheduledTaskExecutionContext) =>
      this.telegramWorkspaceSyncTasks().then((service) =>
        service.syncBroadcastStatsForWorkspace(this.requireWorkspace(context)),
      ),
    'telegram.daily_analytics.sync': (context: ScheduledTaskExecutionContext) =>
      this.runDailyAnalytics(context),
    'telegram.crm.sync': (context: ScheduledTaskExecutionContext) =>
      this.telegramCrmInitialSyncService().then((service) =>
        service.runWorkspace(this.requireWorkspace(context)),
      ),
    'currencies.rates.sync': () =>
      this.currenciesService().then(async (service) => {
        const updated = await service.syncSystemRates();
        return { summary: `Updated ${updated} system exchange rates.` };
      }),
    'telegram_ad_sales.due_deletions': async () => {
      const lifecycle = await this.moduleRef.resolve(
        TelegramAdPlacementLifecycleService,
        undefined,
        { strict: false },
      );
      const lifecycleResult = await lifecycle.reconcilePublishedPlacements();
      const result = await (
        await this.adSalesService()
      ).processDueDeletionBatch(20);
      return {
        summary: `Reconciled ${lifecycleResult.reconciled} published placements; processed ${result.processed} placements, ${result.failed} failed.`,
      };
    },
    'mutual_promotion.publish_due': async () => {
      const result = await (
        await this.mutualPromotionLifecycleService()
      ).processDueActions({ lane: 'publication' });
      return {
        summary: `Published mutual-promotion work: ${result.completed} completed, ${result.retried} retried, ${result.failed} failed.`,
      };
    },
    'mutual_promotion.lifecycle': async () => {
      const [result, direct] = await Promise.all([
        (await this.mutualPromotionLifecycleService()).processDueActions({
          lane: 'maintenance',
        }),
        this.moduleRef
          .resolve<CrossPromotionPlanLifecycleService>(
            CrossPromotionPlanLifecycleService,
            undefined,
            { strict: false },
          )
          .then((service) => service.processDueActions()),
      ]);
      return {
        summary: `Processed ${result.processed} folder actions and ${direct.processed} direct-promotion deletions; completed ${result.completed + direct.completed}, retried ${result.retried + direct.retried}, failed ${result.failed}.`,
        details: { folders: result, direct },
      };
    },
    'telegram.channel_reminders.due': async () => {
      const [service, check] = await Promise.all([
        this.moduleRef.resolve(TelegramChannelRemindersDueService, undefined, {
          strict: false,
        }),
        this.moduleRef.resolve(
          TelegramChannelPublicationCheckDueService,
          undefined,
          { strict: false },
        ),
      ]);
      // Independent reports, one after the other so they do not burst into
      // the same group: a failed delivery of one must not skip the other.
      const [result] = await Promise.allSettled([service.processDueActions()]);
      const [daily] = await Promise.allSettled([check.processDueActions()]);
      if (result.status === 'rejected') throw result.reason;
      if (daily.status === 'rejected') throw daily.reason;
      return {
        summary: `Processed ${result.value.processed} channel reminder assignments and ${daily.value.processed} daily publication checks (${daily.value.sent} messages sent, ${daily.value.rejected} refused by Telegram).`,
      };
    },
    'telegram.post_batches.lifecycle': async () => {
      const result = await (
        await this.telegramPostBatchLifecycleService()
      ).processDueActions();
      return {
        summary: `Considered ${result.considered} post batch deliveries; published ${result.published}, deleted ${result.deleted}.`,
        details: result,
      };
    },
    'operations.notifications.publish_due': async () => {
      const result = await (
        await this.operationsNotificationDueService()
      ).processDueBatch(1_000);
      return {
        summary: `Published ${result.published} notifications; expired ${result.expired}.`,
      };
    },
    'application_logs.cleanup': async () => {
      const result = await (
        await this.applicationLogsService()
      ).cleanupExpiredLogs();
      if (result.disabled) {
        return {
          summary: 'Application log retention is disabled.',
          skipped: true,
        };
      }
      return { summary: `Deleted ${result.deletedCount} expired logs.` };
    },
    'operational_history.cleanup': async () => {
      const [result, ai, drafts, leads, chatReceipts] = await Promise.all([
        (await this.retentionService()).cleanup(),
        (
          await this.moduleRef.resolve(AiUsageRetentionService, undefined, {
            strict: false,
          })
        ).cleanup(),
        (
          await this.moduleRef.resolve(
            TelegramCrmAiDraftRetentionService,
            undefined,
            { strict: false },
          )
        ).cleanup(),
        (
          await this.moduleRef.resolve(
            TelegramLeadRetentionService,
            undefined,
            { strict: false },
          )
        ).cleanup(),
        (
          await this.moduleRef.resolve(TelegramCrmChatReceipts, undefined, {
            strict: false,
          })
        ).cleanup(),
      ]);
      const jobs = await (
        await this.moduleRef.resolve(WorkspaceJobRetentionService, undefined, {
          strict: false,
        })
      ).cleanup();
      const autopilotRuns = await (
        await this.moduleRef.resolve(
          TelegramAiPostingAutopilotRetentionService,
          undefined,
          { strict: false },
        )
      ).cleanup();
      return {
        summary: `Deleted ${result.updateLogs} bot updates, ${result.deliveries} deliveries, ${result.scheduledTaskRuns} task runs, ${result.systemBotUpdateLogs} system bot updates, and ${result.systemBotLinkTokens} expired system bot link tokens; AI retention removed ${ai.operations} operations, ${ai.daily} daily counters, and ${ai.budgetPeriods} budget periods; removed ${drafts} expired CRM AI drafts; removed ${leads.observations} lead observations and ${leads.candidates} transient candidates, ${leads.qualifications} qualifications and ${leads.drafts} candidate drafts; removed ${chatReceipts} expired chat action receipts; removed ${jobs.deleted} finished workspace jobs and ended ${jobs.orphaned} of unsupported kinds; removed ${autopilotRuns} expired autopilot runs.`,
      };
    },
  } satisfies Record<
    string,
    (
      context: ScheduledTaskExecutionContext,
    ) => Promise<ScheduledTaskExecutionResult | void>
  >;

  private async runDailyAnalytics(context: ScheduledTaskExecutionContext) {
    type DailyAnalyticsResult = {
      channelsProcessed: number;
      campaignsProcessed: number;
      errorsCount: number;
    };
    const result = (await (
      await this.dailyAnalyticsSyncService()
    ).runDailyAnalyticsSync({
      workspaceId: this.requireWorkspace(context),
      source: context.trigger === 'MANUAL' ? 'manual' : 'cron',
    })) as DailyAnalyticsResult;
    return {
      summary: `Processed ${result.channelsProcessed} channels, ${result.campaignsProcessed} campaigns, ${result.errorsCount} errors.`,
    };
  }

  private requireWorkspace(context: ScheduledTaskExecutionContext) {
    if (!context.workspaceId) throw new Error('Workspace context is required');
    return context.workspaceId;
  }

  private telegramWorkspaceSyncTasks() {
    return this.moduleRef.resolve(
      TelegramWorkspaceSyncTasksService,
      undefined,
      {
        strict: false,
      },
    );
  }

  private telegramManagedPostReconciliationService() {
    return this.moduleRef.resolve(
      TelegramManagedPostReconciliationService,
      undefined,
      {
        strict: false,
      },
    );
  }

  private fullSyncService() {
    return this.moduleRef.resolve(TelegramWorkspaceFullSyncService, undefined, {
      strict: false,
    });
  }

  private retentionService() {
    return this.moduleRef.resolve(
      OperationalHistoryRetentionService,
      undefined,
      { strict: false },
    );
  }

  private dailyAnalyticsSyncService() {
    return this.moduleRef.resolve(DailyAnalyticsSyncService, undefined, {
      strict: false,
    });
  }

  private telegramCrmInitialSyncService() {
    return this.moduleRef.resolve(TelegramCrmInitialSyncService, undefined, {
      strict: false,
    });
  }

  private currenciesService() {
    return this.moduleRef.resolve(CurrenciesService, undefined, {
      strict: false,
    });
  }

  private adSalesService() {
    return this.moduleRef.resolve(TelegramAdSalesService, undefined, {
      strict: false,
    });
  }

  private applicationLogsService() {
    return this.moduleRef.resolve(ApplicationLogsService, undefined, {
      strict: false,
    });
  }

  private operationsNotificationDueService() {
    return this.moduleRef.resolve(OperationsNotificationDueService, undefined, {
      strict: false,
    });
  }

  private mutualPromotionLifecycleService() {
    return this.moduleRef.resolve(MutualPromotionLifecycleService, undefined, {
      strict: false,
    });
  }

  private telegramPostBatchLifecycleService() {
    return this.moduleRef.resolve(
      TelegramPostBatchLifecycleService,
      undefined,
      {
        strict: false,
      },
    );
  }
}
