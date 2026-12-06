const webInvite =
  /^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\/(?:\+|joinchat\/)([a-z0-9_-]{1,128})\/?$/i;
const telegramInvite = /^tg:\/\/join\?invite=([a-z0-9_-]{1,128})$/i;
const bareInvite = /^\+([a-z0-9_-]{1,128})$/i;

/** The complete input must be a single private invite. The hash is case-sensitive. */
export function parseExactTelegramPrivateInvite(value: string) {
  const raw = value.trim();
  const inviteHash = (webInvite.exec(raw) ??
    telegramInvite.exec(raw) ??
    bareInvite.exec(raw))?.[1];
  return inviteHash ? { inviteHash, inviteLink: `https://t.me/+${inviteHash}` } : null;
}
