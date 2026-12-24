import { parseTelegramInviteReference } from '../imports/telegram-import.helpers';
import { withTelegramReadDeadline } from './telegram-publication-deadline';
import type { StoredTelegramChannelReference } from './telegram-mtproto-client-types';
import type { TelegramMtprotoClient } from './telegram-mtproto.client';

const PAGE_SIZE = 100;
const MAX_PAGES = 3;

export type TelegramPlacementChannelPosts = {
  status: 'CHECKED' | 'PARTIAL' | 'UNAVAILABLE';
  channelTgId: string | null;
  matches: Array<{ messageId: number; messageDate: Date }>;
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
  'createClient' | 'closeClient' | 'resolveStoredChannel'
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
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    const path = url.pathname.replace(/\/+$/, '');
    if (!host.includes('.') || (!path && !url.search)) return null;
    return `${host === 'telegram.me' ? 't.me' : host}${path}${url.search}`;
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
  return withTelegramReadDeadline({
    timeoutMs: 60_000,
    label: 'Telegram placement link search',
    create: (signal) => context.createClient(params, signal),
    close: (client) => context.closeClient(client),
    run: async (client) => {
      const results: TelegramPlacementChannelPosts[] = [];
      for (const channel of params.channels) {
        const result: TelegramPlacementChannelPosts = {
          status: 'PARTIAL',
          channelTgId: null,
          matches: [],
        };
        results.push(result);
        try {
          const { entity } = await context.resolveStoredChannel(
            client,
            channel,
            true,
          );
          result.channelTgId = `-100${String(entity.id)}`;
          let offsetId = 0;
          for (let page = 0; page < MAX_PAGES; page += 1) {
            const posts = await client.getMessages(entity, {
              limit: PAGE_SIZE,
              offsetId,
            });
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
        } catch {
          result.status = 'UNAVAILABLE';
        }
      }
      return results;
    },
  });
}
