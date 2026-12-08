import { queryOptions, type QueryClient } from "@tanstack/react-query";
import type { TelegramChannelMessageTemplate } from "@telegram-system/shared";
import { telegramChannelMessageTemplatesApi, telegramMessageTemplateKeys } from "@/lib/features/telegram/telegram-channel-message-templates-api";
import { renderTelegramChannelMessageTemplate } from "./telegram-channel-message-template-format";

export const savedTelegramMessageTemplateSource = (templateId: string) => queryOptions({
  queryKey: telegramMessageTemplateKeys.savedSource(templateId),
  queryFn: () => telegramChannelMessageTemplatesApi.source({ templateId }),
  staleTime: 60_000,
  retry: false,
});

/** Sending must use the saved version on the server, never a list snapshot held by the UI. */
export async function currentSavedTelegramMessageTemplate(client: QueryClient, templateId: string) {
  const templates = await client.fetchQuery({
    queryKey: telegramMessageTemplateKeys.list(),
    queryFn: telegramChannelMessageTemplatesApi.list,
    staleTime: 0,
  });
  const current = templates.find(({ id }) => id === templateId);
  if (!current) throw new Error("Message template no longer exists");
  return current;
}

export async function renderSavedTelegramMessageTemplate(client: QueryClient, template: TelegramChannelMessageTemplate) {
  const current = await currentSavedTelegramMessageTemplate(client, template.id);
  const { channels } = await client.fetchQuery(savedTelegramMessageTemplateSource(current.id));
  return renderTelegramChannelMessageTemplate(current.bodyTemplate, channels, {
    ...current,
    channelOrder: channels.map(({ id }) => id),
  });
}
