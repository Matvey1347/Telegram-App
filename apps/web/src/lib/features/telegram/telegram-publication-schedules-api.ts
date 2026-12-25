import type { AxiosInstance, AxiosRequestConfig } from "axios";
import type {
  TelegramChannelPublicationScheduleAssignment,
  TelegramChannelPublicationScheduleAssignmentInput,
  TelegramPublicationSchedule,
  TelegramPublicationPlanCalendar,
  TelegramChannelAdTop,
  TelegramChannelPostUnderTop,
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
    ) =>
      (
        await api.get<TelegramPublicationSlotOccurrence[]>(
          `/telegram-channels/${channelId}/publication-schedule/occurrences`,
          { params },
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
    postUnderTop: async (channelId: string, at: string, minutes: number) =>
      (
        await api.get<TelegramChannelPostUnderTop>(
          `/telegram-channels/${channelId}/publication-schedule/post-under-top`,
          { params: { at, minutes } },
        )
      ).data,
    dashboardCalendar: async (channelIds: string[], range: { from: string; to: string }) =>
      (
        await api.get<TelegramDashboardCalendar>(
          "/telegram-publication-schedules/dashboard-calendar",
          { params: { ...range, channelIds: channelIds.join(",") } },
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
