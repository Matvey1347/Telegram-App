import type { TelegramClient } from 'telegram';

/** Check the authenticated identity on the connection that will perform the operation. */
export async function assertExpectedTelegramSender(
  client: TelegramClient,
  expectedTelegramUserId: string,
) {
  const me = await client.getMe();
  if (!me || String(me.id) !== expectedTelegramUserId)
    throw new Error(
      'The Telegram authorization no longer identifies the original sender.',
    );
}
