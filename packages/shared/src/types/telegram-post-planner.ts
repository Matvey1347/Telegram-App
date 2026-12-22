import type { ScheduleManagedPostsBatchResult } from "./telegram-managed-posts";

export type TelegramPostPlannerFormat = {
  id: string;
  telegramChannelId: string;
  name: string;
  description: string | null;
  icon: string | null;
  position: number;
  isActive: boolean;
};

export type TelegramPostPlannerSlot = {
  id: string;
  telegramChannelId: string;
  formatId: string | null;
  postGroupIds: string[];
  weekday: number;
  time: string;
  timezone: string;
  position: number;
  isActive: boolean;
};

export type TelegramPostPlannerAssignment = {
  postId: string;
  title: string;
  currentStatus?: string;
  currentScheduledAt?: string | null;
  scheduledAt: string;
  date: string;
  slotId: string;
  formatId: string | null;
  groupId: string | null;
  provenance: {
    planner: "telegram_posts_auto_calendar";
    reason: string;
    slotId: string;
    formatId: string | null;
    groupId: string | null;
    generatedAt: string;
  };
};

export type TelegramPostPlannerPreviewResult = {
  from: string;
  to: string;
  timezone: string;
  assignments: TelegramPostPlannerAssignment[];
  summary: {
    eligiblePosts: number;
    availableSlots: number;
    plannedPosts: number;
    unfilledSlots: number;
  };
};

export type TelegramPostPlannerPreviewPayload = {
  from: string;
  to: string;
  timezone?: string;
  postGroupIds?: string[];
  formatIds?: string[];
  formatWeights?: Record<string, number>;
  limit?: number;
  rerollOffset?: number;
  excludePostIds?: string[];
};

export type TelegramPostPlannerApplyResult = {
  plannerRunId: string;
  preview: TelegramPostPlannerPreviewResult;
  schedule: ScheduleManagedPostsBatchResult;
};
