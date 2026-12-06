import type { Api, TelegramClient } from 'telegram';

/**
 * Bound the wait for a pooled borrower. Once acquired, closing this borrower
 * leaves sibling work alone, including work on the publication path.
 */
export async function borrowTelegramMtprotoForRequest(
  create: (signal: AbortSignal) => Promise<TelegramClient>,
) {
  const connecting = new AbortController();
  const timer = setTimeout(() => connecting.abort(), 30_000);
  timer.unref();
  try {
    return await create(connecting.signal);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Submit a request whose input peers are already resolved. The sender handles
 * MTProto acknowledgments. The higher-level invoke method can submit a new
 * logical request and sleep through a FloodWait before returning to the caller.
 */
export async function sendResolvedTelegramRequestOnce(
  client: TelegramClient,
  request: Api.AnyRequest,
): Promise<unknown> {
  const sender = client._sender;
  if (!sender || sender.userDisconnected) {
    throw new Error('Telegram request needs a connected sender');
  }
  const pending = sender.send(request);
  if (!pending) throw new Error('Telegram sender did not accept the request');
  return pending;
}
