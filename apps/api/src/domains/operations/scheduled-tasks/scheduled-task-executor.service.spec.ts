import { TelegramAiPostingAutopilotRetentionService } from '../../telegram/telegram-channels/telegram-ai-posting-autopilot-retention.service';
import { TelegramCrmChatReceipts } from '../../telegram/telegram-crm/telegram-crm-chat-receipts.service';
import { WorkspaceJobRetentionService } from '../workspace-jobs/workspace-job-retention.service';
import { TelegramLeadRetentionService } from '../../telegram/telegram-crm/lead-discovery/lead-retention.service';
import { TelegramCrmAiDraftRetentionService } from '../../telegram/telegram-crm/telegram-crm-ai-draft-retention.service';
import { AiUsageRetentionService } from '../ai/ai-usage-retention.service';
import { ApplicationLogsService } from '../application-logs/application-logs.service';
import { CurrenciesService } from '../../finance/currencies/currencies.service';
import { TelegramAdSalesService } from '../../telegram/telegram-ad-sales/telegram-ad-sales.service';
import { OperationalHistoryRetentionService } from '../../telegram/telegram-bots/core/operational-history-retention.service';
import { TelegramEndingLinkCheckService } from '../../telegram/telegram-channels/telegram-ending-link-check.service';
import { TelegramWorkspaceFullSyncService } from '../../telegram/telegram-sync/telegram-workspace-full-sync.service';
import { TelegramInviteLinksAutoSyncService } from '../../telegram/telegram-sync/telegram-invite-links-auto-sync.service';
import { ScheduledTaskExecutorService } from './scheduled-task-executor.service';
import { scheduledTaskWakeNotifier } from '../../../common/scheduled-task-wake-notifier';
import { ScheduledTaskRegistryService } from './scheduled-task-registry.service';
import { TelegramManagedPostReconciliationService } from '../../telegram/telegram-channels/telegram-managed-post-reconciliation.service';
import { TelegramAdPlacementLifecycleService } from '../../telegram/telegram-ad-sales/telegram-ad-placement-lifecycle.service';
import { TelegramCrmInitialSyncService } from '../../telegram/telegram-crm/telegram-crm-initial-sync.service';
import { MutualPromotionLifecycleService } from '../../growth/mutual-promotion-folders/mutual-promotion-lifecycle.service';
import { CrossPromotionPlanLifecycleService } from '../../growth/cross-promotion-plans/cross-promotion-plan-lifecycle.service';
import { TelegramPublisherRightsPrecheckService } from '../../telegram/telegram-channels/telegram-publisher-rights-precheck.service';
import { TelegramChannelRemindersDueService } from '../../telegram/telegram-channels/telegram-channel-reminders-due.service';
import { TelegramChannelPublicationCheckDueService } from '../../telegram/telegram-channels/telegram-channel-publication-check-due.service';

describe('scheduled task registry executors', () => {
  function setup() {
    const fullSync = {
      syncWorkspace: jest.fn().mockResolvedValue({
        summary: 'Synced 3 channels: 2 successful, 1 failed.',
        successful: 2, channelsWithErrors: 1, failures: [],
      }),
    };
    const retention = {
      cleanup: jest.fn().mockResolvedValue({
        updateLogs: 1,
        deliveries: 2,
        scheduledTaskRuns: 3,
        systemBotUpdateLogs: 4,
        systemBotLinkTokens: 0,
      }),
    };
    const leadRetention = {
      cleanup: jest.fn().mockResolvedValue({
        observations: 9,
        candidates: 10,
        qualifications: 11,
        drafts: 12,
      }),
    };
    const draftRetention = { cleanup: jest.fn().mockResolvedValue(8) };
    const aiRetention = {
      cleanup: jest
        .fn()
        .mockResolvedValue({ operations: 5, daily: 6, budgetPeriods: 7 }),
    };
    const managedPosts = {
      publishDueLocallyScheduledManagedPosts: jest
        .fn()
        .mockResolvedValue({ considered: 7, published: 7, failed: 0 }),
      reconcileAllDueManagedPosts: jest.fn().mockResolvedValue({
        checked: 3,
        verified: 2,
        missing: 1,
        localDelivery: { considered: 2, published: 1, failed: 1 },
        autoDeletion: { deleted: 0 },
      }),
    };
    const crmSync = {
      runWorkspace: jest.fn().mockResolvedValue({
        summary: 'Synchronized 2 MTProto CRM sources.',
        details: { accountsProcessed: 2 },
      }),
    };
    const placementLifecycle = {
      reconcilePublishedPlacements: jest
        .fn()
        .mockResolvedValue({ reconciled: 1 }),
    };
    const mutualPromotion = {
      processDueActions: jest.fn().mockResolvedValue({
        considered: 5,
        processed: 4,
        completed: 3,
        retried: 1,
        failed: 0,
        nextDueAt: null,
      }),
      reconcilePublishedDeliveries: jest.fn().mockResolvedValue({
        reconciled: 2,
      }),
    };
    const directPromotion = {
      processDueActions: jest.fn().mockResolvedValue({
        considered: 2,
        processed: 2,
        completed: 1,
        retried: 1,
      }),
    };
    const inviteLinks = {
      syncWorkspace: jest.fn().mockResolvedValue({
        summary: 'Synced invite links for 2/2 channels; 1 new links.',
      }),
    };
    const coverage = {
      processDueActions: jest.fn().mockResolvedValue({ processed: 2 }),
    };
    const publicationCheck = {
      processDueActions: jest
        .fn()
        .mockResolvedValue({ processed: 3, sent: 4, rejected: 1 }),
    };
    const endingLinks = {
      checkWorkspace: jest.fn().mockResolvedValue({ checked: 1, dead: 0 }),
    };
    const services = new Map<unknown, unknown>([
      [TelegramEndingLinkCheckService, endingLinks],
      [TelegramWorkspaceFullSyncService, fullSync],
      [TelegramInviteLinksAutoSyncService, inviteLinks],
      [OperationalHistoryRetentionService, retention],
      [AiUsageRetentionService, aiRetention],
      [TelegramCrmAiDraftRetentionService, draftRetention],
      [TelegramLeadRetentionService, leadRetention],
      [TelegramCrmChatReceipts, { cleanup: jest.fn().mockResolvedValue(4) }],
      [
        WorkspaceJobRetentionService,
        { cleanup: jest.fn().mockResolvedValue({ deleted: 12, orphaned: 1 }) },
      ],
      [
        TelegramAiPostingAutopilotRetentionService,
        { cleanup: jest.fn().mockResolvedValue(7) },
      ],
      [CurrenciesService, {}],
      [TelegramAdSalesService, {}],
      [ApplicationLogsService, {}],
      [TelegramManagedPostReconciliationService, managedPosts],
      [TelegramAdPlacementLifecycleService, placementLifecycle],
      [TelegramCrmInitialSyncService, crmSync],
      [MutualPromotionLifecycleService, mutualPromotion],
      [CrossPromotionPlanLifecycleService, directPromotion],
      [TelegramChannelRemindersDueService, coverage],
      [TelegramChannelPublicationCheckDueService, publicationCheck],
    ]);
    const moduleRef = {
      resolve: jest.fn((token: unknown) =>
        Promise.resolve(services.get(token)),
      ),
      get: jest.fn((token: unknown) => services.get(token)),
    };
    const executor = new ScheduledTaskExecutorService(moduleRef as never);
    return {
      executor,
      fullSync,
      inviteLinks,
      retention,
      aiRetention,
      draftRetention,
      leadRetention,
      managedPosts,
      placementLifecycle,
      crmSync,
      mutualPromotion,
      directPromotion,
      coverage,
      publicationCheck,
      endingLinks,
    };
  }

  it('runs the daily publication check even when coverage reminders fail', async () => {
    const { executor, coverage, publicationCheck } = setup();
    const run = () => executor.executors['telegram.channel_reminders.due']();
    expect((await run()).summary).toBe(
      'Processed 2 channel reminder assignments and 3 daily publication checks (4 messages sent, 1 refused by Telegram).',
    );
    coverage.processDueActions.mockRejectedValueOnce(
      new Error('coverage failed'),
    );
    await expect(run()).rejects.toThrow('coverage failed');
    expect(publicationCheck.processDueActions).toHaveBeenCalledTimes(2);
    publicationCheck.processDueActions.mockRejectedValueOnce(
      new Error('check failed'),
    );
    await expect(run()).rejects.toThrow('check failed');
    expect(coverage.processDueActions).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['SCHEDULE', true],
    ['MANUAL', false],
  ] as const)('runs canonical workspace full sync with a scheduled actor (%s)', async (trigger, nightly) => {
    const { executor, fullSync, endingLinks } = setup();
    const wakeKeys: string[] = [];
    const onWake = (key: string) => wakeKeys.push(key);
    scheduledTaskWakeNotifier.on('changed', onWake);
    const result = await executor.executors['telegram.channels.full_sync']({
      taskKey: 'telegram.channels.full_sync',
      workspaceId: 'workspace-1',
      trigger,
    }).finally(() => scheduledTaskWakeNotifier.off('changed', onWake));
    // Refreshed channel access re-evaluates tasks armed by it once a day.
    expect(wakeKeys).toEqual(['workspace-auto-sync:workspace-1']);
    expect(fullSync.syncWorkspace).toHaveBeenCalledWith({
      workspaceId: 'workspace-1',
      actor: { type: 'SCHEDULED_TASK', nightly },
    });
    expect(endingLinks.checkWorkspace).toHaveBeenCalledWith('workspace-1');
    expect(result).toMatchObject({
      summary: expect.stringContaining('2 successful') as unknown,
    });
  });

  it.each([
    { successful: 0, channelsWithErrors: 9, fails: true },
    { successful: 1, channelsWithErrors: 8, fails: false },
    // Every channel shows only what its administrator may see.
    { successful: 0, channelsWithErrors: 0, fails: false },
  ])(
    'fails the nightly sync only when no channel completed ($successful ok, $channelsWithErrors with errors)',
    async ({ successful, channelsWithErrors, fails }) => {
      const { executor, fullSync } = setup();
      fullSync.syncWorkspace.mockResolvedValue({
        summary: `Synced ${successful}/9 channels.`,
        successful,
        channelsWithErrors,
        failures: [{ channelId: 'channel-1', reason: 'invite_links: No connected Telegram account' }],
      });
      const run = executor.executors['telegram.channels.full_sync']({
        taskKey: 'telegram.channels.full_sync',
        workspaceId: 'workspace-1',
        trigger: 'SCHEDULE',
      });
      const result = await run;
      if (!result) throw new Error('Expected full sync result');
      expect(Boolean(result.failureReason)).toBe(fails);
      expect(result.summary).toContain('channel-1: invite_links: No connected Telegram account');
    },
  );

  it('keeps a finished full sync when the ending link check breaks', async () => {
    const { executor, endingLinks } = setup();
    endingLinks.checkWorkspace.mockRejectedValue(new Error('boom'));
    await expect(
      executor.executors['telegram.channels.full_sync']({
        taskKey: 'telegram.channels.full_sync',
        workspaceId: 'workspace-1',
        trigger: 'SCHEDULE',
      }),
    ).resolves.toMatchObject({
      summary: expect.stringContaining('2 successful') as unknown,
    });
  });

  it('runs the invite-link-only sync for the scheduled workspace', async () => {
    const { executor, inviteLinks, fullSync } = setup();
    const result = await executor.executors['telegram.invite_links.sync']({
      taskKey: 'telegram.invite_links.sync',
      workspaceId: 'workspace-1',
      trigger: 'SCHEDULE',
    });
    expect(inviteLinks.syncWorkspace).toHaveBeenCalledWith('workspace-1');
    expect(fullSync.syncWorkspace).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      summary: expect.stringContaining('1 new links') as unknown,
    });
  });

  it('runs the workspace-scoped Telegram CRM sync', async () => {
    const { executor, crmSync } = setup();
    const result = await executor.executors['telegram.crm.sync']({
      taskKey: 'telegram.crm.sync',
      workspaceId: 'workspace-1',
      trigger: 'SCHEDULE',
    });
    expect(crmSync.runWorkspace).toHaveBeenCalledWith('workspace-1');
    expect(result).toMatchObject({
      summary: expect.stringContaining('2 MTProto CRM sources') as unknown,
    });
  });

  it('publishes deadlines without waiting for maintenance or confirmations', async () => {
    const { executor, managedPosts, placementLifecycle, mutualPromotion } =
      setup();
    managedPosts.reconcileAllDueManagedPosts.mockImplementation(
      () => new Promise(() => {}),
    );
    const result =
      await executor.executors['telegram.managed_posts.publish_due']();
    expect(result.summary).toContain('Dispatched 7');
    expect(
      managedPosts.publishDueLocallyScheduledManagedPosts,
    ).toHaveBeenCalledTimes(1);
    expect(managedPosts.reconcileAllDueManagedPosts).not.toHaveBeenCalled();
    expect(
      placementLifecycle.reconcilePublishedPlacements,
    ).not.toHaveBeenCalled();
    expect(mutualPromotion.reconcilePublishedDeliveries).not.toHaveBeenCalled();
  });

  it('reconciles only the bounded due managed-post queue', async () => {
    const {
      executor,
      managedPosts,
      placementLifecycle,
      mutualPromotion,
      directPromotion,
    } = setup();
    const result =
      await executor.executors['telegram.managed_posts.reconcile_due']();
    expect(managedPosts.reconcileAllDueManagedPosts).toHaveBeenCalledTimes(1);
    expect(
      placementLifecycle.reconcilePublishedPlacements,
    ).toHaveBeenCalledTimes(1);
    expect(mutualPromotion.reconcilePublishedDeliveries).toHaveBeenCalledTimes(
      1,
    );
    expect(directPromotion.processDueActions).toHaveBeenCalledTimes(1);
    expect(result.summary).toContain('verified 2');
    expect(result.summary).toContain('Published 1 locally scheduled');
    expect(result.summary).toContain('1 failed');
    expect(result.summary).toContain('Reconciled 1 ad placements');
    expect(result.summary).toContain('2 mutual-promotion deliveries');
    expect(result.summary).toContain('2 direct-promotion plans');
  });

  it('does not query promotion lifecycles when reconciliation observed no publication', async () => {
    const { executor, managedPosts, mutualPromotion, directPromotion } =
      setup();
    managedPosts.reconcileAllDueManagedPosts.mockResolvedValue({
      checked: 1,
      verified: 0,
      missing: 1,
      localDelivery: { considered: 0, published: 0, failed: 0 },
      autoDeletion: { deleted: 0 },
    });

    await executor.executors['telegram.managed_posts.reconcile_due']();

    expect(mutualPromotion.reconcilePublishedDeliveries).not.toHaveBeenCalled();
    expect(directPromotion.processDueActions).not.toHaveBeenCalled();
  });

  it('runs the due-driven mutual-promotion lifecycle with one aggregate summary', async () => {
    const { executor, mutualPromotion, directPromotion } = setup();
    const result = await executor.executors['mutual_promotion.lifecycle']();

    expect(mutualPromotion.processDueActions).toHaveBeenCalledTimes(1);
    expect(directPromotion.processDueActions).toHaveBeenCalledTimes(1);
    expect(result.summary).toContain('4 folder actions');
    expect(result.summary).toContain('2 direct-promotion deletions');
    expect(result.summary).toContain('retried 2');
    expect(result.details).toMatchObject({
      folders: { considered: 5, completed: 3 },
      direct: { considered: 2, completed: 1 },
    });
  });

  it('reports every operational retention result', async () => {
    const { executor, retention, aiRetention, draftRetention } = setup();
    const result = await executor.executors['operational_history.cleanup']();
    expect(retention.cleanup).toHaveBeenCalledTimes(1);
    expect(result.summary).toContain('3 task runs');
    expect(aiRetention.cleanup).toHaveBeenCalledTimes(1);
    expect(draftRetention.cleanup).toHaveBeenCalledTimes(1);
    expect(result.summary).toContain('8 expired CRM AI drafts');
    expect(result.summary).toContain(
      '9 lead observations and 10 transient candidates',
    );
    expect(result.summary).toContain(
      '5 operations, 6 daily counters, and 7 budget periods',
    );
    expect(result.summary).toContain(
      '12 finished workspace jobs and ended 1 of unsupported kinds',
    );
    // Independent of the autopilot lane: runs with no channel due (task 368).
    expect(result.summary).toContain('7 expired autopilot runs');
  });

  it('registers the required workspace and maintenance definitions', () => {
    const { executor } = setup();
    const definitions = new ScheduledTaskRegistryService(
      executor,
    ).definitions();
    const fullSync = definitions.find(
      (item) => item.key === 'telegram.channels.full_sync',
    );
    expect(fullSync).toMatchObject({
      scope: 'WORKSPACE_OPERATION',
      defaultSchedule: {
        frequency: 'DAILY',
        time: '00:00',
        timezone: 'Europe/Warsaw',
      },
      scheduleEditable: true,
      supportedFrequencies: ['DAILY'],
      notificationSupported: true,
      group: { key: 'TELEGRAM' },
    });
    expect(
      definitions.find((item) => item.key === 'telegram.post_metrics.sync'),
    ).toMatchObject({
      group: { key: 'TELEGRAM' },
      defaultSchedule: { frequency: 'INTERVAL', intervalMinutes: 120 },
    });
    expect(
      definitions.find((item) => item.key === 'telegram.invite_links.sync'),
    ).toMatchObject({
      scope: 'WORKSPACE_OPERATION',
      group: { key: 'TELEGRAM' },
      defaultSchedule: {
        frequency: 'DAILY',
        time: '23:00',
        timezone: 'Europe/Warsaw',
      },
      scheduleEditable: true,
      supportedFrequencies: ['DAILY', 'INTERVAL'],
    });
    expect(
      definitions.find((item) => item.key === 'telegram.crm.sync'),
    ).toMatchObject({
      scope: 'WORKSPACE_OPERATION',
      group: { key: 'TELEGRAM' },
      defaultSchedule: { frequency: 'DAILY', time: '06:00' },
      supportedFrequencies: ['DAILY'],
    });
    expect(
      definitions.find((item) => item.key === 'operational_history.cleanup'),
    ).toMatchObject({ scope: 'SYSTEM_MAINTENANCE' });
    expect(
      definitions.find((item) => item.key === 'application_logs.cleanup'),
    ).toMatchObject({
      scope: 'SYSTEM_MAINTENANCE',
      defaultSchedule: {
        frequency: 'DAILY',
        time: '00:00',
        timezone: 'Europe/Warsaw',
      },
      scheduleEditable: false,
    });
    expect(
      definitions.find((item) => item.key === 'mutual_promotion.lifecycle'),
    ).toMatchObject({
      scope: 'SYSTEM_MAINTENANCE',
      dueDriven: true,
      scheduleEditable: false,
    });
  });

  it('runs the bot-rights pre-check apart from the overdue report', async () => {
    const alerts = {
      processOverdue: jest.fn().mockRejectedValue(new Error('report is stuck')),
    };
    const precheck = {
      processUpcoming: jest.fn().mockResolvedValue({ checked: 1, warned: 1 }),
    };
    const executor = new ScheduledTaskExecutorService({
      resolve: (token: unknown) =>
        Promise.resolve(
          token === TelegramPublisherRightsPrecheckService ? precheck : alerts,
        ),
    } as never);
    await expect(
      executor.executors['telegram.managed_posts.rights_precheck'](),
    ).resolves.toMatchObject({ skipped: false });
    expect(alerts.processOverdue).not.toHaveBeenCalled();
    await expect(
      executor.executors['telegram.managed_posts.overdue_alert'](),
    ).rejects.toThrow('report is stuck');
    expect(precheck.processUpcoming).toHaveBeenCalledTimes(1);
  });
});
