import { Injectable } from '@nestjs/common';
import { fetchPublicMedia } from '../../../telegram/shared/core/public-http-fetch';

const PAGE_LIMIT_BYTES = 2_000_000;
const PAGE_TIMEOUT_MS = 8_000;

/** A Telegram post shows its text only on the channel's web page. */
export function readablePage(value: string) {
  const url = new URL(value.replace(/^http:/i, 'https:'));
  if (!/^(?:www\.)?(?:t|telegram)\.me$/i.test(url.hostname)) return url;
  const parts = url.pathname.split('/').filter(Boolean);
  // A person's page shows the username itself; t.me/s exists only for channels.
  if (parts.length < 2 || parts[0] === 's') return url;
  return new URL(`https://t.me/s/${parts.join('/')}`);
}

/** The contact as a whole word: @ann is not seen in @anna. */
export function pageHasContact(html: string, contact: string) {
  // For a name nobody has, Telegram shows a page that only repeats the name.
  if (html.includes('tgme_page_icon') && !html.includes('tgme_page_title'))
    return false;
  const page = html.replace(/&#(?:64|x40);|%40/gi, '@').toLowerCase();
  const value = contact.trim().toLowerCase();
  if (/^\+[\d\s().-]{7,}$/.test(value)) {
    const digits = value.replace(/\D/g, '');
    return page.replace(/[\s().-]/g, '').includes(digits);
  }
  const name =
    /^(?:@|https?:\/\/(?:www\.)?(?:t\.me|instagram\.com)\/)([\w.]+)/.exec(
      value,
    )?.[1];
  const escaped = (name ?? value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // A username counts as @name or in a link to it, not as a plain word or a mail domain.
  const before = name
    ? '(?:(?<![\\w.])@|(?:t\\.me|telegram\\.me|instagram\\.com)/(?:s/)?|resolve\\?domain=)'
    : '(?<![\\w.])';
  return new RegExp(`${before}${escaped}(?!\\.?\\w)`).test(page);
}

@Injectable()
export class ContactPage {
  /** Our own look at the page, so a contact the model made up is not shown as real. */
  async shows(pageUrl: string, contact: string) {
    try {
      const { status, body } = await fetchPublicMedia(readablePage(pageUrl), {
        limitBytes: PAGE_LIMIT_BYTES,
        timeoutMs: PAGE_TIMEOUT_MS,
        maxRedirects: 3,
        headers: { 'user-agent': 'Mozilla/5.0', 'accept-encoding': 'identity' },
      });
      return status === 200 && pageHasContact(body.toString('utf8'), contact);
    } catch {
      return false;
    }
  }
}
