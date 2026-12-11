/**
 * Single contract for pasted Telegram invite links, used by both the web
 * selector and the API. Returns the canonical `https://t.me/+hash` form or
 * null when the text is not an invite link.
 */
const INVITE_PATH = /^\/(?:\+|joinchat\/)([A-Za-z0-9_-]{1,128})\/?$/i;

/**
 * Same bound and unit as the register DTO: class-validator `@MaxLength(512)`
 * counts Unicode code points, not UTF-16 code units.
 */
export const TELEGRAM_INVITE_LINK_MAX_LENGTH = 512;

export function normalizeTelegramInviteLink(value: string): string | null {
  const text = String(value ?? '').trim();
  if (!text || [...text].length > TELEGRAM_INVITE_LINK_MAX_LENGTH) return null;
  const tgJoin = /^tg:\/\/join\?invite=([A-Za-z0-9_-]{1,128})$/i.exec(text);
  if (tgJoin) return `https://t.me/+${tgJoin[1]}`;
  const bare = /^\+([A-Za-z0-9_-]{1,128})$/.exec(text);
  if (bare) return `https://t.me/+${bare[1]}`;
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    if (
      url.username ||
      url.password ||
      url.port ||
      !['t.me', 'telegram.me'].includes(
        url.hostname.toLowerCase().replace(/^www\./, ''),
      )
    )
      return null;
    const match = INVITE_PATH.exec(url.pathname);
    return match ? `https://t.me/+${match[1]}` : null;
  } catch {
    return null;
  }
}
