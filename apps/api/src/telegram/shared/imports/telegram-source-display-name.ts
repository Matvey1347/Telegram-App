export function telegramBotDisplayName(bot?: {
  label: string;
  runtimeInstances: Array<{
    username: string | null;
    firstName: string | null;
    botTokenMasked: string;
  }>;
}) {
  if (!bot) return 'Telegram bot';
  const runtime = bot.runtimeInstances[0];
  return runtime?.username
    ? `@${runtime.username}`
    : runtime?.firstName ||
        bot.label ||
        runtime?.botTokenMasked ||
        'Telegram bot';
}

export function telegramAccountDisplayName(account?: {
  label: string;
  username: string | null;
  phoneMasked: string | null;
  firstName: string | null;
}) {
  if (!account) return 'MTProto account';
  return account.username
    ? `@${account.username}`
    : account.firstName ||
        account.label ||
        account.phoneMasked ||
        'MTProto account';
}
