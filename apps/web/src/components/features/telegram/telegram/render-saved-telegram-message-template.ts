import type { TelegramChannelMessageTemplate } from "@telegram-system/shared";
import { telegramChannelMessageTemplatesApi } from "@/lib/features/telegram/telegram-channel-message-templates-api";
import { renderTelegramChannelMessageTemplate } from "./telegram-channel-message-template-format";

export async function renderSavedTelegramMessageTemplate(template: TelegramChannelMessageTemplate) {
  const { channels } = await telegramChannelMessageTemplatesApi.source({ templateId: template.id });
  return renderTelegramChannelMessageTemplate(template.bodyTemplate, channels, {
    ...template,
    channelOrder: channels.map(({ id }) => id),
  });
}
