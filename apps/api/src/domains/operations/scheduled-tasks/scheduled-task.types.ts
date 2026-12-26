import type {
  ScheduledTaskFrequency,
  ScheduledTaskGroup,
  ScheduledTaskSchedule,
  ScheduledTaskScope,
} from '@telegram-system/shared';

export type ScheduledTaskExecutionContext = {
  taskKey: string;
  workspaceId: string | null;
  trigger: 'SCHEDULE' | 'MANUAL';
};

export type ScheduledTaskExecutionResult = {
  summary?: string | null;
  skipped?: boolean;
  /** Execution completed but the task itself failed; summary remains available. */
  failureReason?: string;
  details?: unknown;
  /** Unfinished work: the scheduled occurrence repeats after this pause, not at the next schedule slot. */
  continueAfterMs?: number;
};

export type ScheduledTaskDefinition = {
  key: string;
  name: string;
  description: string;
  scope: ScheduledTaskScope;
  defaultSchedule: ScheduledTaskSchedule;
  scheduleEditable: boolean;
  supportedFrequencies: ScheduledTaskFrequency[];
  notificationSupported: boolean;
  group?: ScheduledTaskGroup;
  /** A one-shot task whose next occurrence is derived from persisted domain work. */
  dueDriven?: boolean;
  /**
   * Rollout gate. While it returns false the task's configs are created
   * disabled, stay disarmed, and cannot be enabled or run by hand.
   */
  isAvailable?: () => boolean;
  execute: (
    context: ScheduledTaskExecutionContext,
  ) => Promise<ScheduledTaskExecutionResult | void>;
};

export type ScheduledTaskConfigShape = {
  enabled: boolean;
  schedule: ScheduledTaskSchedule;
  notifyOnSuccess: boolean;
  notifyOnFailure: boolean;
  notificationChannel: 'SYSTEM_TELEGRAM_BOT';
};
