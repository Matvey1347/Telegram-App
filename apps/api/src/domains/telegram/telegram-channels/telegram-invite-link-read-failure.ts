/**
 * Why no connected account could read an invite link, in words the person
 * adding the link can act on. Telegram shows a link to its creator and to the
 * channel owner only, so the same answer means different things by reader.
 */
export type InviteLinkReadAttempt = {
  /** The reader was confirmed as the channel owner in this request. */
  owner: boolean;
  code: string;
};

const NOT_LISTED = 'INVITE_NOT_LISTED';
const NO_CHANNEL_ACCESS = 'NO_CHANNEL_ACCESS';
const NO_ANSWER = 'NO_ANSWER';
/** Telegram refused this reader; asking again will not change the answer. */
const REFUSED =
  /^(INVITE_NOT_LISTED|NO_CHANNEL_ACCESS|CHAT_ADMIN_REQUIRED|CHANNEL_PRIVATE|CHANNEL_INVALID|USER_NOT_PARTICIPANT)$/;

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
  return /resolve the Telegram channel|not connected/i.test(message)
    ? NO_CHANNEL_ACCESS
    : NO_ANSWER;
}

export function inviteLinkReadFailureMessage(
  attempts: InviteLinkReadAttempt[],
): string {
  if (!attempts.length) {
    return 'No connected Telegram account manages invite links for this channel. Connect the channel owner or an administrator with the invite-links permission, then add the link again.';
  }
  const owners = attempts.filter((attempt) => attempt.owner);
  if (owners.some((attempt) => attempt.code === NOT_LISTED)) {
    return 'Telegram does not list this invite link for this channel. Check that the link was created for this channel and has not been deleted.';
  }
  // The owner's answer decides when the owner was asked: a flood wait or a
  // timeout there is temporary, whatever the administrators were told.
  const decisive = owners.length ? owners : attempts;
  if (decisive.every((attempt) => !REFUSED.test(attempt.code))) {
    return 'Telegram did not answer the invite link check. Try again in a minute.';
  }
  return 'The connected accounts could not read this invite link. Telegram shows a link only to its creator and to the channel owner: connect the channel owner’s Telegram account or refresh channel access, then add the link again.';
}
