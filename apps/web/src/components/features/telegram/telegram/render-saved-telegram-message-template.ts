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

/**
 * Sending must use the saved server version. It reads the template by id (not the capped,
 * shared list query) and the channel/invite-link source from a request of its own: a prefetch
 * that started before the link changed is cancelled instead of being shared.
 */
export async function renderSavedTelegramMessageTemplate(client: QueryClient, template: TelegramChannelMessageTemplate) {
  const source = savedTelegramMessageTemplateSource(template.id);
  await client.cancelQueries({ queryKey: source.queryKey });
  const [current, { channels }] = await Promise.all([
    client.fetchQuery({
      queryKey: telegramMessageTemplateKeys.byId(template.id),
      queryFn: () => telegramChannelMessageTemplatesApi.get(template.id),
      staleTime: 0,
      retry: false,
    }),
    client.fetchQuery({ ...source, staleTime: 0 }),
  ]);
  return renderTelegramChannelMessageTemplate(current.bodyTemplate, channels, {
    ...current,
    channelOrder: channels.map(({ id }) => id),
  });
}
