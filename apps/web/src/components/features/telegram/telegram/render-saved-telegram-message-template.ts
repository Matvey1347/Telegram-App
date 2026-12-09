import type { TelegramChannelMessageTemplate } from "@telegram-system/shared";
import { telegramChannelMessageTemplatesApi } from "@/lib/features/telegram/telegram-channel-message-templates-api";
import { renderTelegramChannelMessageTemplate } from "./telegram-channel-message-template-format";

/**
 * Sending always reads the saved template fresh with one direct GET /:id (response cache bypassed
 * for that call only) plus the channel source. Nothing is shared through the query cache, so
 * concurrent preparations never cancel each other and hovering reads nothing.
 */
export async function renderSavedTelegramMessageTemplate(template: Pick<TelegramChannelMessageTemplate, "id">) {
  const [current, { channels }] = await Promise.all([
    telegramChannelMessageTemplatesApi.get(template.id),
    telegramChannelMessageTemplatesApi.source({ templateId: template.id }),
  ]);
  return renderTelegramChannelMessageTemplate(current.bodyTemplate, channels, {
    ...current,
    channelOrder: channels.map(({ id }) => id),
  });
}
