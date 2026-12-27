import { TelegramBotApiError } from '@api/telegram/shared/bot/telegram-bot-api.client';
import {
  fetchPublicMedia,
  PublicFetchError,
} from '@api/telegram/shared/core/public-http-fetch';

/** Telegram takes a photo of at most 5 MB by link and 10 MB as an upload. */
const UPLOAD_LIMIT_BYTES = 10_000_000;
const DOWNLOAD_TIMEOUT_MS = 15_000;

/** Telegram said for certain that it could not take the photo by its link: nothing was sent. */
function isPhotoLinkRefusal(error: unknown): error is TelegramBotApiError {
  return (
    error instanceof TelegramBotApiError &&
    error.explicitRejected &&
    error.errorCode === 400 &&
    /failed to get HTTP URL content|wrong type of the web page content|wrong file identifier\/HTTP URL specified/i.test(
      error.message,
    )
  );
}

/** Telegram refused the link and no upload began: the journal retries it instead of blocking the post. */
function photoNotSent(refusal: Error, cause: unknown) {
  return Object.assign(new Error(refusal.message, { cause }), {
    explicitRejected: true,
    notSent: true,
    errorCode: 408,
  });
}

/** The photo's bytes, or null when another attempt cannot help: it is gone, too large or not public. */
async function downloadPhoto(url: string): Promise<Buffer | null> {
  try {
    const { status, body } = await fetchPublicMedia(url, {
      limitBytes: UPLOAD_LIMIT_BYTES,
      timeoutMs: DOWNLOAD_TIMEOUT_MS,
      allowHttp: true,
    });
    if (status === 200) return body.length ? body : null;
    if (status >= 500 || status === 408 || status === 429)
      throw new Error(`Photo host answered ${status}`);
    return null;
  } catch (error) {
    if (error instanceof PublicFetchError && error.code !== 'TIMEOUT')
      return null;
    throw error;
  }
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
    let bytes: Buffer | null;
    try {
      bytes = await downloadPhoto(photo);
      // The claim may have ended during the download.
      if (bytes) await beforeUpload();
    } catch (cause) {
      throw photoNotSent(error, cause);
    }
    // The photo is really gone: the owner sees Telegram's own reason.
    if (!bytes) throw error;
    return upload(fields, bytes);
  }
}
