// Telegram's bot API documents no list of error texts for a bot that cannot post
// to a channel, so the list below is explicit and conservative. Anything not on it
// is a content refusal: another bot would receive the same answer, so the post
// stays BLOCKED and the owner sees it. Extend the list only with texts collected
// on a test channel (docs/telegram/BOT_PUBLISHING_PLAN.md, section 5.2).
const SENDER_REFUSAL_TEXTS = [
  'bot was kicked',
  'bot is not a member',
  'bot is not a participant',
  'not enough rights to send',
  'have no rights to send',
  'need administrator rights in the channel chat',
  'chat_write_forbidden',
  'chat_admin_required',
  'chat not found',
];

export function isSenderRefusal(input: {
  errorCode?: number;
  message?: string;
  errorMessage?: string;
}) {
  if (input.errorCode === 401) return true;
  if (input.errorCode !== 400 && input.errorCode !== 403) return false;
  // The MTProto rights check keeps the RPC name beside a readable message.
  const text =
    `${input.message ?? ''} ${input.errorMessage ?? ''}`.toLowerCase();
  return SENDER_REFUSAL_TEXTS.some((known) => text.includes(known));
}
