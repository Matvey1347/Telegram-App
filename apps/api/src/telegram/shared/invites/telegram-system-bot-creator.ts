/** The production bot ID is the numeric prefix of its token; never return the token. */
export function isProductionBotInviteCreator(
  creatorId: string | null | undefined,
  productionToken = process.env.TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN,
) {
  const botId = productionToken?.trim().split(':')[0];
  return Boolean(botId && /^\d+$/.test(botId) && creatorId === botId);
}
