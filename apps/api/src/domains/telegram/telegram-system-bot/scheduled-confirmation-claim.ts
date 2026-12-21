import { TelegramBotApiError } from '@api/telegram/shared/bot/telegram-bot-api.types';
import { Logger } from '@nestjs/common';
import { sanitizeOperationalError } from '../../../common/security/operational-error';

const logger = new Logger('PublicationConfirmation');

export function dispatchConfirmation(send: () => Promise<unknown>) {
  void Promise.resolve()
    .then(send)
    .catch((error: unknown) => {
      logger.warn(
        `Bot confirmation failed: ${sanitizeOperationalError(error)}`,
      );
    });
}

/** A claim is retained when Telegram may have accepted the message. */
export async function sendWithScheduledConfirmationClaim(
  claim: (at: Date) => Promise<boolean>,
  release: (at: Date, error?: unknown) => Promise<unknown>,
  send: () => Promise<{ status: string }>,
) {
  const at = new Date();
  if (!(await claim(at))) return;
  try {
    const result = await send();
    if (result.status !== 'SENT') await release(at);
  } catch (error) {
    const cause = error instanceof Error ? error.cause : undefined;
    const code =
      cause && typeof cause === 'object' && 'code' in cause
        ? cause.code
        : undefined;
    const connectionNeverStarted =
      code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'ECONNREFUSED';
    if (
      connectionNeverStarted ||
      (error instanceof TelegramBotApiError &&
        error.explicitRejected &&
        error.errorCode != null &&
        error.errorCode >= 400 &&
        error.errorCode < 500)
    ) {
      await release(at, error);
    }
    throw error;
  }
}
