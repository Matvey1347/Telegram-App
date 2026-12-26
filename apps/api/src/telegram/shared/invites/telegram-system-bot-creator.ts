import { productionSystemBotId } from '../../../config/telegram-system-bot-id';

export function isProductionBotInviteCreator(
  creatorId: string | null | undefined,
  botId = productionSystemBotId(),
) {
  return Boolean(botId && creatorId === botId);
}
