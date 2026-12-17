import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';

export function notifyManagedPostSchedulePersisted<T>(
  persisted: T,
  scheduleAt?: Date,
  hasAdSalePlacement = false,
  hasAutoDelete = false,
) {
  if (scheduleAt || hasAutoDelete) {
    notifyScheduledTaskDueWorkChanged('telegram.managed_posts.reconcile_due');
    // The bot-rights pre-check lane is armed by the earliest post time.
    notifyScheduledTaskDueWorkChanged('telegram.managed_posts.overdue_alert');
  }
  if (!scheduleAt && hasAdSalePlacement) {
    notifyScheduledTaskDueWorkChanged('telegram_ad_sales.due_deletions');
  }
  return persisted;
}
