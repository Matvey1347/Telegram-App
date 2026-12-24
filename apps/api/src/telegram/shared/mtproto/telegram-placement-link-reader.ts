import { parseTelegramInviteReference } from '../imports/telegram-import.helpers';
import { withTelegramReadDeadline } from './telegram-publication-deadline';
import { getTelegramFloodWaitSeconds } from './telegram-session-errors';
import type { StoredTelegramChannelReference } from './telegram-mtproto-client-types';
import type { TelegramMtprotoClient } from './telegram-mtproto.client';

const PAGE_SIZE = 100;
const MAX_PAGES = 3;
/*
 * The read deadline aborts the session that publications share, so this read
 * stops by itself long before it: no new call after the budget, each call bounded.
 */
const BUDGET_MS = 15_000;
const CALL_MS = 7_000;

export type TelegramPlacementChannelPosts = {
  status: 'CHECKED' | 'PARTIAL' | 'UNAVAILABLE' | 'SKIPPED';
  channelTgId: string | null;
  channelTitle?: string;
  channelUsername?: string;
  matches: Array<{ messageId: number; messageDate: Date }>;
  /** Telegram asked to wait while reading this channel. */
  flooded?: boolean;
};

export type TelegramPlacementReadParams = {
  apiId: string;
  apiHash: string;
  session: string;
  channels: StoredTelegramChannelReference[];
  linkKeys: string[];
  since: Date;
};

type Context = Pick<
  TelegramMtprotoClient,
  'createClient' | 'closeClient' | 'resolveStoredChannel' | 'withTimeout'
>;

/** Comparable form of a link: all invite spellings collapse to the hash. */
export function placementLinkKey(value: string): string | null {
  const trimmed = value.trim();
  const tgInvite = /^tg:\/\/join\?invite=([A-Za-z0-9_-]+)$/i.exec(trimmed);
  if (tgInvite) return `invite:${tgInvite[1]}`;
  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  const invite = parseTelegramInviteReference(withScheme);
  if (invite) return `invite:${invite.inviteHash}`;
  try {
    const url = new URL(withScheme);
    const host = url.host.replace(/^www\./, '');
    const rest = `${url.search}${url.hash}`;
    const path = url.pathname.replace(/\/+$/, '');
    if (!host.includes('.') || (!path && !rest)) return null;
    return `${host === 'telegram.me' ? 't.me' : host}${path}${rest}`;
  } catch {
    return null;
  }
}

type LinkHolder = { url?: unknown };
type PlacementPost = {
  message?: string;
  entities?: object[];
  replyMarkup?: object;
  media?: object;
};

/** Visible URLs, hidden text links, buttons and the preview page of a post. */
function postLinkKeys(post: PlacementPost): Array<string | null> {
  const inText: string[] =
    (post.message ?? '').match(
      /(?:https?:\/\/|tg:\/\/|(?:t|telegram)\.me\/)[^\s<>()"'«»]+/gi,
    ) ?? [];
  const entities = (post.entities ?? []) as LinkHolder[];
  const markup = post.replyMarkup as
    | { rows?: Array<{ buttons: LinkHolder[] }> }
    | undefined;
  const preview = post.media as { webpage?: LinkHolder } | undefined;
  const links: unknown[] = [
    ...inText.map((url) => url.replace(/[.,;:!?…]+$/, '')),
    ...entities.map((entity) => entity.url),
    ...(markup?.rows ?? []).flatMap((row) =>
      row.buttons.map((button) => button.url),
    ),
    preview?.webpage?.url,
  ];
  return links.flatMap((url) =>
    typeof url === 'string' ? [placementLinkKey(url)] : [],
  );
}

/**
 * One bounded, user-initiated read of recent channel posts that carry one of
 * the links. Never joins a channel, and a missing match proves nothing.
 */
export function readTelegramPlacementPosts(
  context: Context,
  params: TelegramPlacementReadParams,
): Promise<TelegramPlacementChannelPosts[]> {
  const wanted = new Set(params.linkKeys);
  // Counted from before the connection, like the deadline itself.
  const startedAt = Date.now();
  const spent = () => Date.now() - startedAt >= BUDGET_MS;
  return withTelegramReadDeadline({
    timeoutMs: 60_000,
    label: 'Telegram placement link search',
    create: (signal) => context.createClient(params, signal),
    close: (client) => context.closeClient(client),
    run: async (client) => {
      const results: TelegramPlacementChannelPosts[] = [];
      let flooded = false;
      for (const channel of params.channels) {
        const result: TelegramPlacementChannelPosts = {
          status: 'SKIPPED',
          channelTgId: null,
          matches: [],
        };
        results.push(result);
        if (flooded || spent()) continue;
        let pages = 0;
        try {
          const { entity } = await context.withTimeout(
            context.resolveStoredChannel(client, channel, true),
            CALL_MS,
            'Telegram placement channel lookup',
          );
          result.channelTgId = `-100${String(entity.id)}`;
          if ('title' in entity) result.channelTitle = entity.title;
          if ('username' in entity && entity.username)
            result.channelUsername = entity.username;
          result.status = 'PARTIAL';
          let offsetId = 0;
          while (pages < MAX_PAGES && !(pages && spent())) {
            const posts = await context.withTimeout(
              client.getMessages(entity, { limit: PAGE_SIZE, offsetId }),
              CALL_MS,
              'Telegram placement history read',
            );
            pages += 1;
            let reachedStart = posts.length < PAGE_SIZE;
            for (const post of posts) {
              const messageDate = new Date(Number(post.date) * 1000);
              if (messageDate < params.since) reachedStart = true;
              else if (postLinkKeys(post).some((key) => key && wanted.has(key)))
                result.matches.push({ messageId: post.id, messageDate });
            }
            if (reachedStart) {
              result.status = 'CHECKED';
              break;
            }
            offsetId = posts[posts.length - 1].id;
          }
        } catch (error) {
          result.status = pages ? 'PARTIAL' : 'UNAVAILABLE';
          flooded = getTelegramFloodWaitSeconds(error) !== null;
          if (flooded) result.flooded = true;
        }
      }
      return results;
    },
  });
}
