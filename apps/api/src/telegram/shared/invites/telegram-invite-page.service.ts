import { Injectable, Optional } from '@nestjs/common';
import { cutText } from '@api/common/cut-text';
import { telegramAvatarDataUrl } from '../mtproto/telegram-crm-profile-photos';
import { TelegramInvitePreviewService, TelegramInviteExpiredError } from './telegram-invite-preview.service';

export type TelegramInvitePage = {
  title: string;
  photoUrl: string | null;
  subscribers: number | null;
};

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

/** What the page of a channel or an invite says; null for a page that names no channel. */
export function parseTelegramInvitePage(html: string) {
  // An invite that does not work has a general heading instead of this block.
  const block = /<div class="tgme_page_title"[^>]*>([\s\S]*?)<\/div>/.exec(
    html,
  )?.[1];
  const text = decode(
    (block ?? '')
      .replace(/<i class="verified-icon">[^<]*<\/i>/g, '')
      .replace(/<[^>]*>/g, ''),
  )
    .replace(/[\p{Cc}\s]+/gu, ' ')
    .trim();
  const title = cutText(text, 160);
  if (!title) return null;
  const source = /<img class="tgme_page_photo_image" src="([^"]+)"/.exec(
    html,
  )?.[1];
  // "23 107 subscribers", or "5 members, 2 online" for a group; a person or a bot has neither.
  const extra = /<div class="tgme_page_extra"[^>]*>([^<]*)/.exec(html)?.[1];
  const count = /^\s*(\d[\d\s]*)(?:subscriber|member)/.exec(
    decode(extra ?? ''),
  )?.[1];
  return {
    title,
    photo: source ? decode(source) : null,
    subscribers: count ? Number(count.replace(/\s/g, '')) : null,
  };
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

/** The general heading Telegram shows for an invite that no longer works. */
const DEAD_INVITE =
  /<meta property="og:title" content="Join group chat on Telegram">/;

const readInviteHtml = async (hash: string) =>
  (
    await readBytes(
      `https://t.me/+${encodeURIComponent(hash)}`,
      /^text\/html\b/i,
      PAGE_BYTES,
    ).catch(() => null)
  )?.toString('utf8') ?? null;

/** The name an invite shows to everybody, read without an account; null when it shows none. */
export async function readTelegramInviteTitle(
  hash: string,
): Promise<string | null> {
  const page = await readInviteHtml(hash);
  return (page && parseTelegramInvitePage(page)?.title) || null;
}

/**
 * Whether people can still open an invite, read from its public page without
 * an account. Anything but Telegram's own "no such invite" page is not proof.
 */
export async function readTelegramInviteState(
  hash: string,
): Promise<'ALIVE' | 'DEAD' | 'UNKNOWN'> {
  const page = await readInviteHtml(hash);
  if (!page) return 'UNKNOWN';
  if (parseTelegramInvitePage(page)) return 'ALIVE';
  return DEAD_INVITE.test(page) ? 'DEAD' : 'UNKNOWN';
}

/**
 * Read a public channel page, or preview an invite through the configured
 * account when the public page has no data. No membership is requested.
 * Successful results are remembered for ten minutes without logging the link.
 */
@Injectable()
export class TelegramInvitePageService {
  constructor(
    @Optional() private readonly preview?: TelegramInvitePreviewService,
  ) {}
  private readonly pages = new Map<
    string,
    { until: number; page: Promise<TelegramInvitePage | null> }
  >();
  private started: number[] = [];

  read(lead: string, workspaceId?: string, signalExpired = false): Promise<TelegramInvitePage | null> {
    const now = Date.now();
    const key = `${workspaceId ?? ''}:${signalExpired}:${lead}`;
    const known = this.pages.get(key);
    if (known && known.until > now) return known.page;
    this.started = this.started.filter((at) => at > now - 60_000);
    if (
      !/^(?:\+[\w-]{8,64}|[a-z][a-z\d_]{3,31})$/.test(lead) ||
      this.started.length >= REQUESTS_PER_MINUTE
    )
      return Promise.resolve(null);
    this.started.push(now);
    const page = this.load(lead, workspaceId, signalExpired)
      .catch((error: unknown) => {
        if (error instanceof TelegramInviteExpiredError) {
          if (this.pages.get(key)?.page === page) this.pages.delete(key);
          throw error;
        }
        return null;
      })
      .then((result) => {
        if (!result && this.pages.get(key)?.page === page)
          this.pages.delete(key);
        return result;
      });
    this.pages.delete(key);
    this.pages.set(key, { until: now + REMEMBER_MS, page });
    if (this.pages.size > MEMORY_LIMIT)
      this.pages.delete(this.pages.keys().next().value as string);
    return page;
  }

  private async load(
    lead: string,
    workspaceId?: string,
    signalExpired = false,
  ): Promise<TelegramInvitePage | null> {
    const html = await readBytes(
      `https://t.me/${lead}`,
      /^text\/html\b/i,
      PAGE_BYTES,
    ).catch(() => null);
    const page = html && parseTelegramInvitePage(html.toString('utf8'));
    // A name of a person or a bot is not the name of a channel.
    if (!page || (!lead.startsWith('+') && page.subscribers === null))
      return lead.startsWith('+')
        ? ((await this.preview?.read(lead, workspaceId, signalExpired)) ?? null)
        : null;
    const address = photoAddress(page.photo);
    // A channel without a readable picture still has its name.
    const bytes = address
      ? await readBytes(address, /^image\//i, PHOTO_BYTES).catch(() => null)
      : null;
    const publicPage = {
      title: page.title,
      photoUrl: (bytes && (await telegramAvatarDataUrl(bytes))) || null,
      subscribers: page.subscribers,
    };
    if (
      lead.startsWith('+') &&
      (!publicPage.photoUrl || publicPage.subscribers === null)
    ) {
      const preview = await this.preview
        ?.read(lead, workspaceId, signalExpired)
        .catch((error: unknown) => {
          if (error instanceof TelegramInviteExpiredError) throw error;
          return null;
        });
      if (preview)
        return {
          title: preview.title || publicPage.title,
          photoUrl: preview.photoUrl ?? publicPage.photoUrl,
          subscribers: preview.subscribers ?? publicPage.subscribers,
        };
    }
    return publicPage;
  }
}
