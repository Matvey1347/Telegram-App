import { TelegramBotApiError } from '@api/telegram/shared/bot/telegram-bot-api.client';
import { fetchPublicMedia } from '@api/telegram/shared/core/public-http-fetch';

/** Telegram takes a photo of at most 5 MB by link and 10 MB as an upload. */
const UPLOAD_LIMIT_BYTES = 10_000_000;
const DOWNLOAD_TIMEOUT_MS = 15_000;

/** Telegram said for certain that it could not take the photo by its link: nothing was sent. */
function isPhotoLinkRefusal(error: unknown) {
  return (
    error instanceof TelegramBotApiError &&
    error.explicitRejected &&
    error.errorCode === 400 &&
    /failed to get HTTP URL content|wrong type of the web page content|wrong file identifier\/HTTP URL specified/i.test(
      error.message,
    )
  );
}

/**
 * Sends a photo by link; when Telegram cannot fetch the link, uploads the same photo itself.
 * Any other outcome, an unknown one included, is passed on: the photo is never sent twice.
 */
export async function sendBotPhotoWithUpload<TAck>(
  body: Record<string, unknown>,
  send: () => Promise<TAck>,
  upload: (fields: Record<string, unknown>, bytes: Buffer) => Promise<TAck>,
  beforeUpload: () => Promise<void>,
): Promise<TAck> {
  try {
    return await send();
  } catch (error) {
    const { photo, ...fields } = body;
    if (typeof photo !== 'string' || !isPhotoLinkRefusal(error)) throw error;
    const bytes = await fetchPublicMedia(photo, {
      limitBytes: UPLOAD_LIMIT_BYTES,
      timeoutMs: DOWNLOAD_TIMEOUT_MS,
      allowHttp: true,
    })
      .then(({ status, body: content }) =>
        status === 200 && content.length ? content : null,
      )
      .catch(() => null);
    // The photo is really gone: the owner sees Telegram's own reason.
    if (!bytes) throw error;
    await beforeUpload();
    return upload(fields, bytes);
  }
}
