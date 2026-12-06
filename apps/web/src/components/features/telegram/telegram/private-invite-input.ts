import { parseExactTelegramPrivateInvite } from "@telegram-system/shared/telegram-private-invite";

// This only routes invite-like input away from the single-channel endpoint.
// Admission validates the complete input using the shared exact parser.
const privateInviteMarker =
  /(?:t\.me|telegram\.me)[^\s/]*\/(?:\+|joinchat\/)|https?:\/\/[^\s]+\/(?:\+|joinchat\/)|tg:\/\/join\?/iu;

export function isPrivateInviteInput(value: string) {
  return Boolean(parseExactTelegramPrivateInvite(value)) || privateInviteMarker.test(value);
}
