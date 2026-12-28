import { iconToResolvedEmoji } from '../../../common/icons/resolved-emoji';
import { appendChannelEndingSignature } from '@telegram-system/shared';

export type ChannelEndingSource = {
  title: string;
  username: string | null;
  description: string | null;
  inviteLink: string | null;
  defaultInviteLink: { url: string; isRevoked: boolean } | null;
  publicInviteLink: { url: string; isRevoked: boolean } | null;
  presentationIcon: any;
};

/** The ending every ordinary post of the channel carries: the configured one, else the channel signature. */
export function channelPostEnding(
  configured: unknown,
  channel: ChannelEndingSource | null | undefined,
) {
  if (typeof configured === 'string' && configured.trim()) return configured;
  return appendChannelEndingSignature('', {
    title: channel?.title,
    username: channel?.username,
    mainInviteLink: channel?.defaultInviteLink?.isRevoked
      ? null
      : channel?.defaultInviteLink?.url,
    publicInviteLink: channel?.publicInviteLink?.isRevoked
      ? null
      : channel?.publicInviteLink?.url,
    inviteLink: channel?.inviteLink,
    description: channel?.description,
    presentationIconPresentation: iconToResolvedEmoji(
      channel?.presentationIcon ?? null,
    ),
  });
}

const TELEGRAM_LINK =
  /https?:\/\/(?:www\.)?(?:t|telegram)\.me\/[^\s<>()[\]{}"'|]+/giu;
const TAGS = /^(?:#[\p{L}\p{N}_]+\s*)+$/u;
/** `📣 [Channel](link)` or a bare link, optionally followed by ` | #tag`. */
const SIGNATURE =
  /^(?:!\[[^\]]*\]\(tg:\/\/emoji\?id=\d+\)|[^\p{L}\p{N}[\](]*)\s*(?:\*\*)?(?:\[[^\]\n]+\]\(([^\s()]+)\)|(https?:\/\/\S+?))(?:\*\*)?(\s*\|\s*(?:#[\p{L}\p{N}_]+\s*)+)?$/u;

const linkKey = (url: string) =>
  url
    .trim()
    .replace(/^https?:\/\/(?:www\.)?(?:t|telegram)\.me\//iu, '')
    .replace(/\/+$/u, '');

/** Links in the closing lines, where a channel signature can stand. */
export function closingTelegramLinks(text: string) {
  return closingLines(text).flatMap(
    ({ line }) => line.match(TELEGRAM_LINK) ?? [],
  );
}

function closingLines(text: string) {
  return text
    .split('\n')
    .map((line, index) => ({ line: line.trim(), index }))
    .filter(({ line }) => line)
    .slice(-3);
}

/**
 * Puts the channel ending on a post that lacks it. A signature with another
 * link of the same channel (a bare or outdated one) is replaced in place, so
 * a post never ends with two of them.
 */
export function applyChannelEnding(
  text: string,
  ending: string,
  ownLinks: readonly string[],
) {
  const wanted = ending.trim();
  if (!wanted || text.includes(wanted)) return text;
  const own = new Set(ownLinks.map(linkKey));
  const current = new Set((wanted.match(TELEGRAM_LINK) ?? []).map(linkKey));
  const lines = text.trimEnd().split('\n');
  for (const { line, index } of closingLines(text).reverse()) {
    const signature = SIGNATURE.exec(line);
    const link = signature?.[1] ?? signature?.[2];
    if (!link || !(own.has(linkKey(link)) || current.has(linkKey(link)))) {
      if (TAGS.test(line)) continue;
      break;
    }
    // The same link with the channel emoji is this ending, only spelt otherwise.
    if (current.has(linkKey(link)) && line.includes('tg://emoji')) return text;
    lines[index] = `${wanted}${signature?.[3] ?? ''}`;
    return lines.join('\n');
  }
  return [text.trimEnd(), wanted].filter(Boolean).join('\n\n');
}
