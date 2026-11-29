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

export async function renderSavedTelegramMessageTemplate(client: QueryClient, template: TelegramChannelMessageTemplate) {
  const { channels } = await client.fetchQuery(savedTelegramMessageTemplateSource(template.id));
  return renderTelegramChannelMessageTemplate(template.bodyTemplate, channels, {
    ...template,
    channelOrder: channels.map(({ id }) => id),
  });
}
