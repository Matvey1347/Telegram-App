import type { AxiosInstance, AxiosRequestConfig } from "axios";
import type {
  TelegramChannelPublicationScheduleAssignment,
  TelegramChannelPublicationScheduleAssignmentInput,
  TelegramPublicationSchedule,
  TelegramPublicationPlanCalendar,
  TelegramChannelAdTop,
  TelegramPostUnderTop,
  TelegramDashboardCalendar,
  TelegramPublicationScheduleInput,
  TelegramPublicationSlotOccurrence,
  TelegramPublicationSlotOccurrencesByChannel,
} from "@telegram-system/shared";

export function createTelegramPublicationSchedulesApi(
  api: AxiosInstance,
  silentFeedbackConfig?: AxiosRequestConfig,
) {
  return {
    list: async () =>
      (
        await api.get<TelegramPublicationSchedule[]>(
          "/telegram-publication-schedules",
        )
      ).data,
    create: async (payload: TelegramPublicationScheduleInput) =>
      (
        await api.post<TelegramPublicationSchedule>(
          "/telegram-publication-schedules",
          payload,
        )
      ).data,
    update: async (id: string, payload: TelegramPublicationScheduleInput) =>
      (
        await api.patch<TelegramPublicationSchedule>(
          `/telegram-publication-schedules/${id}`,
          payload,
        )
      ).data,
    remove: async (id: string) =>
      (
        await api.delete<TelegramPublicationSchedule>(
          `/telegram-publication-schedules/${id}`,
        )
      ).data,
    getAssignment: async (channelId: string) =>
      (
        await api.get<TelegramChannelPublicationScheduleAssignment | null>(
          `/telegram-channels/${channelId}/publication-schedule`,
        )
      ).data,
    assign: async (
      channelId: string,
      payload: TelegramChannelPublicationScheduleAssignmentInput,
    ) =>
      (
        await api.put<TelegramChannelPublicationScheduleAssignment>(
          `/telegram-channels/${channelId}/publication-schedule`,
          payload,
        )
      ).data,
    assignQuiet: async (
      channelId: string,
      payload: TelegramChannelPublicationScheduleAssignmentInput,
    ) =>
      (
        await api.put<TelegramChannelPublicationScheduleAssignment>(
          `/telegram-channels/${channelId}/publication-schedule`,
          payload,
          silentFeedbackConfig,
        )
      ).data,
    occurrences: async (
      channelId: string,
      params: { from: string; to: string },
      workspaceId?: string,
    ) =>
      (
        await api.get<TelegramPublicationSlotOccurrence[]>(
          `/telegram-channels/${channelId}/publication-schedule/occurrences`,
          { params, ...(workspaceId ? { headers: { "X-Bypass-Response-Cache": "1", "X-Workspace-Id": workspaceId } } : {}) },
        )
      ).data,
    occurrencesByChannels: async (
      channelIds: string[],
      params: { from: string; to: string },
    ) =>
      (
        await api.get<TelegramPublicationSlotOccurrencesByChannel>(
          "/telegram-publication-schedules/occurrences",
          { params: { ...params, channelIds: channelIds.join(",") } },
        )
      ).data,
    adTop: async (channelId: string, at: string) =>
      (
        await api.get<TelegramChannelAdTop>(
          `/telegram-channels/${channelId}/publication-schedule/ad-top`,
          { params: { at } },
        )
      ).data,
    postsUnderTops: async (ads: { channelId: string; at: string; minutes: number }[]) =>
      (
        await api.post<TelegramPostUnderTop[]>(
          "/telegram-publication-schedules/posts-under-tops",
          { ads },
          silentFeedbackConfig,
        )
      ).data,
    dashboardCalendar: async (channelIds: string[], range: { from: string; to: string }, workspaceId?: string) =>
      (
        await api.get<TelegramDashboardCalendar>(
          "/telegram-publication-schedules/dashboard-calendar",
          { params: { ...range, channelIds: channelIds.join(",") }, ...(workspaceId ? { headers: { "X-Bypass-Response-Cache": "1", "X-Workspace-Id": workspaceId } } : {}) },
        )
      ).data,
    calendar: async (
      scheduleId: string | undefined,
      params: { from: string; to: string; displayCurrency?: string },
    ) =>
      (
        await api.get<TelegramPublicationPlanCalendar>(
          "/telegram-publication-schedules/calendar",
          { params: scheduleId ? { ...params, scheduleId } : params },
        )
      ).data,
  };
}
