import { getTelegramFloodWaitSeconds } from './telegram-session-errors';

/** A limited or timed-out reader must not issue another request in this pass. */
export class InviteReadStopError extends Error {
  constructor(
    readonly kind: 'timeout' | 'flood',
    message: string,
    readonly seconds: number | null,
  ) {
    super(message);
    this.name = 'InviteReadStopError';
  }
}

export function inviteReadStop(error: unknown): InviteReadStopError | null {
  if (error instanceof InviteReadStopError) return error;
  const code =
    error &&
    typeof error === 'object' &&
    'errorMessage' in error &&
    typeof error.errorMessage === 'string'
      ? error.errorMessage
      : '';
  const seconds =
    getTelegramFloodWaitSeconds(error) ?? getTelegramFloodWaitSeconds(code);
  if (seconds)
    return new InviteReadStopError('flood', `FLOOD_WAIT_${seconds}`, seconds);
  const message =
    `${error instanceof Error ? error.message : String(error)} ${code}`.trim();
  if (/FLOOD_WAIT/i.test(message))
    return new InviteReadStopError('flood', message, null);
  if (
    /timed out|INVITE_READ_TIMEOUT|temporarily unavailable after timeout/i.test(
      message,
    )
  )
    return new InviteReadStopError('timeout', message, null);
  return null;
}

export function inviteReadStopWarning(stop: InviteReadStopError) {
  return stop.kind === 'timeout'
    ? 'INVITE_READ_TIMEOUT'
    : stop.seconds
      ? `FLOOD_WAIT_${stop.seconds}`
      : 'FLOOD_WAIT';
}

/** Shared by parallel reads in one account's invite discovery. */
export class InviteReadPass {
  stopped: InviteReadStopError | null = null;
  photosUnavailable = false;

  async photo(read: () => Promise<string | null>) {
    if (this.photosUnavailable) return null;
    try {
      return await read();
    } catch (error) {
      if (inviteReadStop(error)?.kind !== 'timeout') throw error;
      this.photosUnavailable = true;
      return null;
    }
  }

  record(error: unknown) {
    const stop = inviteReadStop(error);
    if (stop && !this.stopped) this.stopped = stop;
    return stop;
  }
}
