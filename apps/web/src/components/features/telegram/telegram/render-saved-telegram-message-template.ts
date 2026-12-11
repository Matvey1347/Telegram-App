import type { TelegramChannelMessageTemplate } from "@telegram-system/shared";
import { telegramChannelMessageTemplatesApi } from "@/lib/features/telegram/telegram-channel-message-templates-api";
import { renderTelegramChannelMessageTemplate } from "./telegram-channel-message-template-format";

/**
 * Sending makes one request: the server answers with the saved template and its channel source
 * read together, so a concurrent edit can never mix two template versions. Nothing goes through
 * the query cache, so parallel preparations do not interfere and hovering reads nothing.
 */
export async function renderSavedTelegramMessageTemplate(template: Pick<TelegramChannelMessageTemplate, "id">) {
  const { template: current, channels } = await telegramChannelMessageTemplatesApi.source({ templateId: template.id });
  if (!current) throw new Error("Message template is missing from the server response");
  return renderTelegramChannelMessageTemplate(current.bodyTemplate, channels, {
    ...current,
    channelOrder: channels.map(({ id }) => id),
  });
}
