"use client";

import type { useTelegramCalendarState } from "./use-telegram-calendar-state";
import type { useTelegramCalendarModel } from "./use-telegram-calendar-model";
import type { TelegramPostWorkspaceProps } from "./telegram-post-workspace-model";
import type { useTelegramWorkspaceView } from "./use-telegram-workspace-view";
import { usePostScheduleBatchJob } from "./use-post-schedule-batch-job";

type Input = Pick<
  ReturnType<typeof useTelegramCalendarState>,
  | "setCalendarBatchSelectedPostIds"
  | "setCalendarBatchTimeChoiceByPostId"
  | "setCalendarBatchCustomTimeByPostId"
  | "calendarBatchBusy"
  | "setCalendarBatchBusy"
> &
  Pick<ReturnType<typeof useTelegramCalendarModel>, "calendarBatchPlan"> &
  Pick<TelegramPostWorkspaceProps, "channelId"> &
  Pick<
    ReturnType<typeof useTelegramWorkspaceView>,
    "t" | "pushToast" | "localizedApiError"
  >;

export function useTelegramManualScheduling(input: Input) {
  const {
    setCalendarBatchSelectedPostIds,
    setCalendarBatchTimeChoiceByPostId,
    setCalendarBatchCustomTimeByPostId,
    calendarBatchBusy,
    setCalendarBatchBusy,
    calendarBatchPlan,
    channelId,
    t,
    pushToast,
    localizedApiError,
  } = input;
  const scheduleBatch = usePostScheduleBatchJob(channelId);

  const toggleCalendarBatchPostSelection = (postId: string) => {
    setCalendarBatchSelectedPostIds((current) => {
      if (current.includes(postId)) {
        setCalendarBatchTimeChoiceByPostId((choices) => {
          const next = { ...choices };
          delete next[postId];
          return next;
        });
        setCalendarBatchCustomTimeByPostId((times) => {
          const next = { ...times };
          delete next[postId];
          return next;
        });
        return current.filter((value) => value !== postId);
      }
      return [...current, postId];
    });
  };

  const clearCalendarBatchSelection = () => {
    setCalendarBatchSelectedPostIds([]);
    setCalendarBatchTimeChoiceByPostId({});
    setCalendarBatchCustomTimeByPostId({});
  };

  const scheduleCalendarBatch = async () => {
    const assignments = calendarBatchPlan.assignments;
    if (!assignments.length || calendarBatchBusy) return;
    setCalendarBatchBusy(true);
    try {
      const remaining = await scheduleBatch(assignments);
      if (!remaining) return;
      const asked = new Set(assignments.map(({ postId }) => postId));
      setCalendarBatchSelectedPostIds((current) =>
        current.filter((postId) => !asked.has(postId) || remaining.has(postId)),
      );
    } catch (scheduleError) {
      pushToast(
        localizedApiError(
          scheduleError,
          t("telegram.posts.calendar.error.scheduleDay"),
        ),
        "error",
        7000,
      );
    } finally {
      setCalendarBatchBusy(false);
    }
  };

  return {
    toggleCalendarBatchPostSelection,
    clearCalendarBatchSelection,
    scheduleCalendarBatch,
  };
}
