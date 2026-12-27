/** Only the numeric bot ID may leave the configuration boundary. */
export function productionSystemBotId() {
  const id = process.env.TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN?.trim().split(':')[0];
  return id && /^\d+$/.test(id) ? id : null;
}
