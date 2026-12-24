import { Injectable } from '@nestjs/common';
import { inviteLinkDiscoveryEnabled } from '../../telegram/telegram-sync/telegram-invite-links-auto-sync.service';
import { ScheduledTaskExecutorService } from './scheduled-task-executor.service';
import type { ScheduledTaskDefinition } from './scheduled-task.types';

@Injectable()
export class ScheduledTaskRegistryService {
  constructor(private readonly executor: ScheduledTaskExecutorService) {}

  definitions(): ScheduledTaskDefinition[] {
    return [
      {
        key: 'agents.run_due',
        name: 'AI agents',
        description: 'Runs enabled workspace agents when they are due or requested.',
        scope: 'SYSTEM_MAINTENANCE',
        defaultSchedule: { frequency: 'INTERVAL', intervalMinutes: 60, timezone: 'Europe/Warsaw' },
        scheduleEditable: false,
        supportedFrequencies: ['INTERVAL'],
        notificationSupported: false,
        dueDriven: true,
        execute: this.executor.executors['agents.run_due'],
      },
      {
        key: 'telegram.ai_posting.autopilot',
        name: 'AI Posting Autopilot',
        description: 'Replenishes verified editorial drafts and fills channel calendar slots.',
        scope: 'SYSTEM_MAINTENANCE',
        defaultSchedule: { frequency: 'INTERVAL', intervalMinutes: 60, timezone: 'Europe/Warsaw' },
        scheduleEditable: false,
        supportedFrequencies: ['INTERVAL'],
        notificationSupported: false,
        dueDriven: true,
        execute: this.executor.executors['telegram.ai_posting.autopilot'],
      },
      {
        key: 'telegram.managed_posts.publish_due',
        name: 'Scheduled Telegram publication delivery',
        description:
          'Publishes due local posts independently of identity checks and cleanup.',
        scope: 'SYSTEM_MAINTENANCE',
        defaultSchedule: {
          frequency: 'INTERVAL',
          intervalMinutes: 1,
          timezone: 'Europe/Warsaw',
        },
        scheduleEditable: false,
        supportedFrequencies: ['INTERVAL'],
        notificationSupported: false,
        dueDriven: true,
        execute: this.executor.executors['telegram.managed_posts.publish_due'],
      },
      {
        key: 'telegram.managed_posts.reconcile_due',
        name: 'Telegram managed post identity reconciliation',
        description:
          'Verifies actual published Telegram identities for due scheduled managed posts.',
        scope: 'SYSTEM_MAINTENANCE',
        defaultSchedule: {
          frequency: 'INTERVAL',
          intervalMinutes: 1,
          timezone: 'Europe/Warsaw',
        },
        scheduleEditable: false,
        supportedFrequencies: ['INTERVAL'],
        notificationSupported: false,
        dueDriven: true,
        execute:
          this.executor.executors['telegram.managed_posts.reconcile_due'],
      },
      {
        key: 'telegram.managed_posts.organic_bot_report',
        name: 'Organic Bot API publication notifications',
        description:
          'Sends confirmed publication notifications to linked workspace groups.',
        scope: 'SYSTEM_MAINTENANCE',
        defaultSchedule: {
          frequency: 'INTERVAL',
          intervalMinutes: 5,
          timezone: 'Europe/Warsaw',
        },
        scheduleEditable: false,
        supportedFrequencies: ['INTERVAL'],
        notificationSupported: false,
        dueDriven: true,
        execute: this.executor.executors['telegram.managed_posts.organic_bot_report'],
      },
      {
        key: 'telegram.managed_posts.overdue_alert',
        name: 'Overdue publication report',
        description:
          'Wakes only when a post is due to be reported; reports from stored states, no polling.',
        scope: 'SYSTEM_MAINTENANCE',
        defaultSchedule: {
          frequency: 'INTERVAL',
          intervalMinutes: 5,
          timezone: 'Europe/Warsaw',
        },
        scheduleEditable: false,
        supportedFrequencies: ['INTERVAL'],
        notificationSupported: false,
        dueDriven: true,
        execute: this.executor.executors['telegram.managed_posts.overdue_alert'],
      },
      {
        key: 'telegram.managed_posts.rights_precheck',
        name: 'Bot rights check before publication',
        description:
          'Wakes only for channels with a local post due within an hour and warns when their bots cannot post.',
        scope: 'SYSTEM_MAINTENANCE',
        defaultSchedule: {
          frequency: 'INTERVAL',
          intervalMinutes: 5,
          timezone: 'Europe/Warsaw',
        },
        scheduleEditable: false,
        supportedFrequencies: ['INTERVAL'],
        notificationSupported: false,
        dueDriven: true,
        execute:
          this.executor.executors['telegram.managed_posts.rights_precheck'],
      },
      {
        key: 'telegram.channels.full_sync',
        group: {
          key: 'TELEGRAM',
          name: 'Telegram sync',
          description:
            'Independent Telegram synchronization tasks and notifications.',
        },
        name: 'Sync all Telegram channels',
        description:
          'Runs the canonical full sync for every active Telegram channel in the workspace.',
        scope: 'WORKSPACE_OPERATION',
        defaultSchedule: {
          frequency: 'DAILY',
          time: '00:00',
          timezone: 'Europe/Warsaw',
        },
        scheduleEditable: true,
        supportedFrequencies: ['DAILY'],
        notificationSupported: true,
        execute: this.executor.executors['telegram.channels.full_sync'],
      },
      {
        key: 'telegram.invite_links.sync',
        group: {
          key: 'TELEGRAM',
          name: 'Telegram sync',
          description:
            'Independent Telegram synchronization tasks and notifications.',
        },
        name: 'Telegram invite links sync',
        description:
          'Adds new Telegram invite links daily; the daily full channel sync refreshes existing links.',
        scope: 'WORKSPACE_OPERATION',
        defaultSchedule: {
          frequency: 'DAILY',
          time: '23:00',
          timezone: 'Europe/Warsaw',
        },
        scheduleEditable: true,
        supportedFrequencies: ['DAILY', 'INTERVAL'],
        notificationSupported: true,
        isAvailable: inviteLinkDiscoveryEnabled,
        execute: this.executor.executors['telegram.invite_links.sync'],
      },
      {
        key: 'telegram.post_metrics.sync',
        group: {
          key: 'TELEGRAM',
          name: 'Telegram sync',
          description:
            'Independent Telegram synchronization tasks and notifications.',
        },
        name: 'Telegram post metrics sync',
        description:
          'Refreshes post views, reactions and audience snapshots for workspace channels.',
        scope: 'WORKSPACE_OPERATION',
        defaultSchedule: {
          frequency: 'INTERVAL',
          intervalMinutes: 120,
          timezone: 'Europe/Warsaw',
        },
        scheduleEditable: true,
        supportedFrequencies: ['INTERVAL'],
        notificationSupported: true,
        execute: this.executor.executors['telegram.post_metrics.sync'],
      },
      {
        key: 'telegram.broadcast_stats.sync',
        group: {
          key: 'TELEGRAM',
          name: 'Telegram sync',
          description:
            'Independent Telegram synchronization tasks and notifications.',
        },
        name: 'Telegram broadcast stats sync',
        description:
          'Downloads channel broadcast analytics from connected MTProto admin accounts.',
        scope: 'WORKSPACE_OPERATION',
        defaultSchedule: {
          frequency: 'DAILY',
          time: '04:00',
          timezone: 'Europe/Warsaw',
        },
        scheduleEditable: true,
        supportedFrequencies: ['DAILY'],
        notificationSupported: true,
        execute: this.executor.executors['telegram.broadcast_stats.sync'],
      },
      {
        key: 'telegram.daily_analytics.sync',
        group: {
          key: 'TELEGRAM',
          name: 'Telegram sync',
          description:
            'Independent Telegram synchronization tasks and notifications.',
        },
        name: 'Daily analytics sync',
        description:
          'Creates audience snapshots and recalculates campaign analytics for the workspace.',
        scope: 'WORKSPACE_OPERATION',
        defaultSchedule: {
          frequency: 'DAILY',
          time: '05:00',
          timezone: 'Europe/Warsaw',
        },
        scheduleEditable: true,
        supportedFrequencies: ['DAILY'],
        notificationSupported: true,
        execute: this.executor.executors['telegram.daily_analytics.sync'],
      },
      {
        key: 'telegram.crm.sync',
        group: {
          key: 'TELEGRAM',
          name: 'Telegram sync',
          description:
            'Independent Telegram synchronization tasks and notifications.',
        },
        name: 'Telegram CRM sync',
        description:
          'Synchronizes CRM dialogs for every selected connected MTProto account in the workspace.',
        scope: 'WORKSPACE_OPERATION',
        defaultSchedule: {
          frequency: 'DAILY',
          time: '06:00',
          timezone: 'Europe/Warsaw',
        },
        scheduleEditable: true,
        supportedFrequencies: ['DAILY'],
        notificationSupported: true,
        execute: this.executor.executors['telegram.crm.sync'],
      },
      {
        key: 'currencies.rates.sync',
        name: 'Currency rates sync',
        description:
          'Fetches the system-wide official exchange-rate graph once per day.',
        scope: 'SYSTEM_MAINTENANCE',
        defaultSchedule: {
          frequency: 'DAILY',
          time: '03:00',
          timezone: 'Europe/Warsaw',
        },
        scheduleEditable: false,
        supportedFrequencies: ['DAILY'],
        notificationSupported: false,
        execute: this.executor.executors['currencies.rates.sync'],
      },
      {
        key: 'telegram_ad_sales.due_deletions',
        name: 'Ad sales due deletions',
        description:
          'Processes due deletion of published Telegram ad placements.',
        scope: 'SYSTEM_MAINTENANCE',
        defaultSchedule: {
          frequency: 'INTERVAL',
          intervalMinutes: 15,
          timezone: 'Europe/Warsaw',
        },
        scheduleEditable: false,
        supportedFrequencies: ['INTERVAL'],
        notificationSupported: false,
        dueDriven: true,
        execute: this.executor.executors['telegram_ad_sales.due_deletions'],
      },
      {
        key: 'mutual_promotion.publish_due',
        name: 'Mutual promotion publication',
        description:
          'Publishes due mutual-promotion posts independently of analytics and deletion.',
        scope: 'SYSTEM_MAINTENANCE',
        defaultSchedule: {
          frequency: 'INTERVAL',
          intervalMinutes: 1,
          timezone: 'Europe/Warsaw',
        },
        scheduleEditable: false,
        supportedFrequencies: ['INTERVAL'],
        notificationSupported: false,
        dueDriven: true,
        execute: this.executor.executors['mutual_promotion.publish_due'],
      },
      {
        key: 'mutual_promotion.lifecycle',
        name: 'Mutual promotion lifecycle',
        description:
          'Captures boundaries, reconciles confirmations, and removes Telegram copies at folder end.',
        scope: 'SYSTEM_MAINTENANCE',
        defaultSchedule: {
          frequency: 'INTERVAL',
          intervalMinutes: 1,
          timezone: 'Europe/Warsaw',
        },
        scheduleEditable: false,
        supportedFrequencies: ['INTERVAL'],
        notificationSupported: false,
        dueDriven: true,
        execute: this.executor.executors['mutual_promotion.lifecycle'],
      },
      {
        key: 'telegram.post_batches.lifecycle',
        name: 'Telegram post batch lifecycle',
        description: 'Publishes and removes due durable post batch deliveries.',
        scope: 'SYSTEM_MAINTENANCE',
        defaultSchedule: {
          frequency: 'INTERVAL',
          intervalMinutes: 1,
          timezone: 'Europe/Warsaw',
        },
        scheduleEditable: false,
        supportedFrequencies: ['INTERVAL'],
        notificationSupported: false,
        dueDriven: true,
        execute: this.executor.executors['telegram.post_batches.lifecycle'],
      },
      {
        key: 'application_logs.cleanup',
        name: 'Application logs cleanup',
        description:
          'Deletes expired application logs according to retention settings.',
        scope: 'SYSTEM_MAINTENANCE',
        defaultSchedule: {
          frequency: 'DAILY',
          time: '00:00',
          timezone: 'Europe/Warsaw',
        },
        scheduleEditable: false,
        supportedFrequencies: ['DAILY'],
        notificationSupported: false,
        execute: this.executor.executors['application_logs.cleanup'],
      },
      {
        key: 'telegram.channel_reminders.due',
        name: 'Publication coverage and daily check notifications',
        description:
          'Checks publication coverage in subscribed workspaces and sends the daily published-versus-planned report to linked notification groups.',
        scope: 'SYSTEM_MAINTENANCE',
        defaultSchedule: {
          frequency: 'INTERVAL',
          intervalMinutes: 60,
          timezone: 'Europe/Warsaw',
        },
        scheduleEditable: false,
        supportedFrequencies: ['INTERVAL'],
        notificationSupported: false,
        dueDriven: true,
        execute: this.executor.executors['telegram.channel_reminders.due'],
      },
      {
        key: 'operations.notifications.publish_due',
        name: 'Notification publication and retention',
        description:
          'Publishes persisted due notifications and removes expired notification history.',
        scope: 'SYSTEM_MAINTENANCE',
        defaultSchedule: {
          frequency: 'INTERVAL',
          intervalMinutes: 60,
          timezone: 'Europe/Warsaw',
        },
        scheduleEditable: false,
        supportedFrequencies: ['INTERVAL'],
        notificationSupported: false,
        dueDriven: true,
        execute:
          this.executor.executors['operations.notifications.publish_due'],
      },
      {
        key: 'operational_history.cleanup',
        name: 'Operational history cleanup',
        description: 'Deletes expired terminal scheduler and bot history.',
        scope: 'SYSTEM_MAINTENANCE',
        defaultSchedule: {
          frequency: 'DAILY',
          time: '01:00',
          timezone: 'Europe/Warsaw',
        },
        scheduleEditable: false,
        supportedFrequencies: ['DAILY'],
        notificationSupported: false,
        execute: this.executor.executors['operational_history.cleanup'],
      },
    ];
  }

  get(key: string) {
    return (
      this.definitions().find((definition) => definition.key === key) ?? null
    );
  }
}
