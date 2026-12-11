import { HttpException } from '@nestjs/common';

/**
 * Why no connected account could read an invite link, in words the person
 * adding the link can act on. Telegram shows a link to its creator and to the
 * channel owner only, so the same answer means different things by reader.
 */
export type InviteLinkReadAttempt = {
  /**
   * Confirmed as the channel owner in this request. The channel resolved for
   * this reader a moment ago, so its refusal is about the link itself.
   */
  owner: boolean;
  /** Owner by the stored access row only; the live check did not confirm it. */
  storedOwner: boolean;
  code: string;
};

const NOT_LISTED = 'INVITE_NOT_LISTED';
const READER_REFUSED = 'READER_REFUSED';
const NO_ANSWER = 'NO_ANSWER';
/** Asking the same reader later can succeed; every other code is a refusal. */
const TEMPORARY =
  /^(NO_ANSWER|FLOOD(_PREMIUM)?_WAIT_\d+|TIMEOUT|RPC_CALL_FAIL)$/;

export function inviteLinkReadFailureCode(error: unknown): string {
  const rpc = (error as { errorMessage?: unknown } | null)?.errorMessage;
  if (typeof rpc === 'string' && /^[A-Z0-9_]{1,100}$/.test(rpc)) {
    return /^INVITE_HASH_(EXPIRED|INVALID)$/.test(rpc) ? NOT_LISTED : rpc;
  }
  const message = error instanceof Error ? error.message : '';
  // The shared MTProto layer replaces the two invite-hash codes and an empty
  // export with these sentences.
  if (
    /invite link (is invalid|has expired)|did not return this invite link/i.test(
      message,
    )
  )
    return NOT_LISTED;
  // Our own 4xx (account not connected, channel not resolved) is a definite
  // refusal; anything else is a timeout or a transport failure.
  return error instanceof HttpException ? READER_REFUSED : NO_ANSWER;
}

export function isTemporaryInviteLinkReadFailure(code: string): boolean {
  return TEMPORARY.test(code);
}

export function inviteLinkReadFailureMessage(
  attempts: InviteLinkReadAttempt[],
): string {
  if (!attempts.length) {
    return 'No connected Telegram account manages invite links for this channel. Connect the channel owner or an administrator with the invite-links permission, then add the link again.';
  }
  if (
    attempts.some((attempt) => attempt.owner && attempt.code === NOT_LISTED)
  ) {
    return 'Telegram does not list this invite link for this channel. Check that the link was created for this channel and has not been deleted.';
  }
  // The owner's answer decides when the owner was asked: a flood wait or a
  // timeout there is temporary, whatever the administrators were told.
  const owners = attempts.filter(
    (attempt) => attempt.owner || attempt.storedOwner,
  );
  const decisive = owners.length ? owners : attempts;
  if (decisive.every((attempt) => TEMPORARY.test(attempt.code))) {
    return 'Telegram did not answer the invite link check. Try again in a minute.';
  }
  return owners.length
    ? 'The channel owner’s connected account could not read this invite link. Refresh channel access for this channel, then add the link again.'
    : 'The connected accounts could not read this invite link. Telegram shows a link only to its creator and to the channel owner: connect the channel owner’s Telegram account, then add the link again.';
}
