import { Injectable } from '@nestjs/common';
import { telegramAvatarDataUrl } from '../mtproto/telegram-crm-profile-photos';

export type TelegramInvitePage = { title: string; photoUrl: string | null };

const TIMEOUT_MS = 5_000;
const PAGE_BYTES = 256 * 1024;
const PHOTO_BYTES = 256 * 1024;
const REMEMBER_MS = 10 * 60_000;
const MEMORY_LIMIT = 200;
const REQUESTS_PER_MINUTE = 20;
const PHOTO_HOST =
  /^[a-z\d-]+\.(?:telesco\.pe|cdn-telegram\.org|telegram-cdn\.org)$/;

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};
const decode = (text: string) =>
  text.replace(
    /&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]+));/gi,
    (whole, decimal?: string, hex?: string, name?: string) => {
      if (name) return ENTITIES[name.toLowerCase()] ?? whole;
      const code = decimal ? Number(decimal) : parseInt(hex!, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    },
  );

/** The name and picture address on an invite page; null for a page that names no channel. */
export function parseTelegramInvitePage(html: string) {
  // An invite that does not work has a general heading instead of this block.
  const block = /<div class="tgme_page_title"[^>]*>([\s\S]*?)<\/div>/.exec(
    html,
  )?.[1];
  const text = decode((block ?? '').replace(/<[^>]*>/g, ''))
    .replace(/[\p{Cc}\s]+/gu, ' ')
    .trim();
  // Cut by whole characters: half an emoji cannot be stored.
  const title = [...text].slice(0, 160).join('');
  if (!title) return null;
  const source = /<img class="tgme_page_photo_image" src="([^"]+)"/.exec(
    html,
  )?.[1];
  return { title, photo: source ? decode(source) : null };
}

/** Only Telegram's own file hosts; the letters it draws for a missing photo are not one. */
function photoAddress(source: string | null) {
  if (!source || !URL.canParse(source)) return null;
  const url = new URL(source);
  return url.protocol === 'https:' &&
    !url.port &&
    !url.username &&
    PHOTO_HOST.test(url.hostname)
    ? url
    : null;
}

/** Stops reading at the limit, whatever length the answer declares. */
async function readBytes(
  address: string | URL,
  type: RegExp,
  limit: number,
): Promise<Buffer | null> {
  const response = await fetch(address, {
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { 'accept-language': 'en' },
  });
  if (
    response.status !== 200 ||
    !type.test(response.headers.get('content-type') ?? '') ||
    !response.body
  ) {
    await response.body?.cancel();
    return null;
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/**
 * What the public page of an invite shows to anyone. No Telegram account takes
 * part, so nothing is joined and nobody learns our rights there. An invite is
 * read once and remembered for ten minutes, a failure too; nothing is logged,
 * because the address is the invite.
 */
@Injectable()
export class TelegramInvitePageService {
  private readonly pages = new Map<
    string,
    { until: number; page: Promise<TelegramInvitePage | null> }
  >();
  private started: number[] = [];

  read(inviteHash: string): Promise<TelegramInvitePage | null> {
    const now = Date.now();
    const known = this.pages.get(inviteHash);
    if (known && known.until > now) return known.page;
    this.started = this.started.filter((at) => at > now - 60_000);
    if (
      !/^[\w-]{8,64}$/.test(inviteHash) ||
      this.started.length >= REQUESTS_PER_MINUTE
    )
      return Promise.resolve(null);
    this.started.push(now);
    const page = this.load(inviteHash).catch(() => null);
    this.pages.delete(inviteHash);
    this.pages.set(inviteHash, { until: now + REMEMBER_MS, page });
    if (this.pages.size > MEMORY_LIMIT)
      this.pages.delete(this.pages.keys().next().value as string);
    return page;
  }

  /** The page read a moment ago, without a new request. */
  recall(inviteHash: string): Promise<TelegramInvitePage | null> {
    const known = this.pages.get(inviteHash);
    return known && known.until > Date.now()
      ? known.page
      : Promise.resolve(null);
  }

  private async load(inviteHash: string): Promise<TelegramInvitePage | null> {
    const html = await readBytes(
      `https://t.me/+${inviteHash}`,
      /^text\/html\b/i,
      PAGE_BYTES,
    );
    const page = html && parseTelegramInvitePage(html.toString('utf8'));
    if (!page) return null;
    const address = photoAddress(page.photo);
    // A channel without a readable picture still has its name.
    const bytes = address
      ? await readBytes(address, /^image\//i, PHOTO_BYTES).catch(() => null)
      : null;
    return {
      title: page.title,
      photoUrl: (bytes && (await telegramAvatarDataUrl(bytes))) || null,
    };
  }
}
