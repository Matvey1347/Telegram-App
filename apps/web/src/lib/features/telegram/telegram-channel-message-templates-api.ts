import type {
  TelegramChannelMessageTemplate,
  TelegramChannelMessageTemplatePayload,
  TelegramMessageTemplateSourceResponse,
  TelegramMessageTemplateSourcePayload,
} from "@telegram-system/shared";
import { api } from "@/lib/api";

const basePath = "/telegram-channel-message-templates";
const silentFeedback = { feedback: { mode: "silent" } } as never;

export const telegramMessageTemplateKeys = {
  all: ["telegram-channel-message-templates"] as const,
  list: () => ["telegram-channel-message-templates", "list"] as const,
  byId: (templateId: string) =>
    ["telegram-channel-message-templates", "item", templateId] as const,
  sources: () => ["telegram-channel-message-templates", "source"] as const,
  savedSource: (templateId: string) =>
    ["telegram-channel-message-templates", "source", "saved", templateId] as const,
  source: (channelIds: string[]) =>
    ["telegram-channel-message-templates", "source", ...channelIds] as const,
};

export const telegramChannelMessageTemplatesApi = {
  list: async () =>
    (await api.get<TelegramChannelMessageTemplate[]>(basePath)).data,
  get: async (id: string) =>
    (
      await api.get<TelegramChannelMessageTemplate>(`${basePath}/${id}`, {
        headers: { "X-Bypass-Response-Cache": "1" },
      })
    ).data,
  create: async (payload: TelegramChannelMessageTemplatePayload) =>
    (await api.post<TelegramChannelMessageTemplate>(basePath, payload)).data,
  update: async (id: string, payload: TelegramChannelMessageTemplatePayload) =>
    (
      await api.patch<TelegramChannelMessageTemplate>(
        `${basePath}/${id}`,
        payload,
      )
    ).data,
  remove: async (id: string) =>
    (await api.delete<{ success: boolean }>(`${basePath}/${id}`)).data,
  source: async (input: string[] | TelegramMessageTemplateSourcePayload) =>
    (
      await api.post<TelegramMessageTemplateSourceResponse>(
        `${basePath}/source`,
        Array.isArray(input) ? { channelIds: input } : input,
        silentFeedback,
      )
    ).data,
};
