import { createHash } from 'node:crypto';
import { StringSession } from 'telegram/sessions';

let reserved: string | undefined;

async function fingerprint(value: string) {
  const session = new StringSession(value);
  await session.load();
  const key = session.authKey?.getKey();
  if (!key?.length) throw new Error('Telegram account unavailable');
  return createHash('sha256').update(key).digest('hex');
}

/** Reserve the configured Test auth key before accepting requests. */
export async function reservePreviewSession(session: string) {
  reserved = await fingerprint(session);
}

/** Preview opens only the reserved key; other operations cannot borrow it. */
export async function checkPreviewSession(
  session: string | undefined,
  preview: boolean,
) {
  if (!reserved) {
    if (preview) throw new Error('Telegram account unavailable');
    return;
  }
  if (!session) {
    if (preview) throw new Error('Telegram account unavailable');
    return;
  }
  const actual = await fingerprint(session).catch(() => undefined);
  const matches = actual === reserved;
  if (matches !== preview) throw new Error('Telegram account unavailable');
}
