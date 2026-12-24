import { createHash } from 'node:crypto';
import { Api } from 'telegram';
import { parseTelegramHtml } from './telegram-html-parser';
import {
  telegramHtmlToMtprotoHtml,
  telegramMarkupToHtml,
} from './telegram-markup';

/** Telegram derives these from the visible text, which is compared itself. */
const automatic = [
  Api.MessageEntityUrl,
  Api.MessageEntityEmail,
  Api.MessageEntityMention,
  Api.MessageEntityHashtag,
  Api.MessageEntityCashtag,
  Api.MessageEntityBotCommand,
  Api.MessageEntityPhone,
  Api.MessageEntityBankCard,
];
const plainStyles = [
  Api.MessageEntityBold,
  Api.MessageEntityItalic,
  Api.MessageEntityUnderline,
  Api.MessageEntityStrike,
  Api.MessageEntitySpoiler,
  Api.MessageEntityCode,
];

/** Spellings Telegram treats as one destination: root slash, host case, legacy invites. */
function linkDestination(value: string) {
  try {
    const url = new URL(value);
    if (url.hostname === 'telegram.me') url.hostname = 't.me';
    return url.href.replace(
      /^(https?:\/\/t\.me\/)joinchat\/(?=[\w-]+$)/,
      '$1+',
    );
  } catch {
    return value;
  }
}

function meaning(entity: Api.TypeMessageEntity, label: string) {
  if (entity instanceof Api.MessageEntityTextUrl) {
    const destination = linkDestination(entity.url);
    // Such a link is what Telegram derives from its label alone: the address as
    // written, or http for a bare domain. Any other scheme is a destination.
    return [label, `http://${label}`].some(
      (own) => linkDestination(own) === destination,
    )
      ? ''
      : `link:${destination}`;
  }
  if (entity instanceof Api.MessageEntityCustomEmoji)
    return `emoji:${entity.documentId.toString()}`;
  if (entity instanceof Api.MessageEntityMentionName)
    return `user:${entity.userId.toString()}`;
  if (entity instanceof Api.MessageEntityPre) return `pre:${entity.language}`;
  if (entity instanceof Api.MessageEntityBlockquote)
    return `quote:${Boolean(entity.collapsed)}`;
  if (plainStyles.some((style) => entity instanceof style))
    return entity.className;
  return automatic.some((type) => entity instanceof type) ? '' : null;
}

/**
 * Digest of the visible characters and what each one links to or looks like.
 * Whitespace is ignored because Telegram trims entity edges there. An entity
 * this cannot interpret yields null, never a match.
 */
export function telegramCaptionIdentity(
  text: string,
  entities: Api.TypeMessageEntity[],
): string | null {
  const units = text.split('');
  const perUnit = units.map(() => [] as string[]);
  for (const entity of entities) {
    const end = entity.offset + entity.length;
    const value = meaning(entity, text.slice(entity.offset, end));
    if (value === null) return null;
    if (value)
      for (let at = entity.offset; at < Math.min(end, units.length); at += 1)
        perUnit[at].push(value);
  }
  const visible = units.flatMap((unit, at) =>
    /\s/.test(unit) ? [] : [[unit, ...new Set(perUnit[at].sort())]],
  );
  return createHash('sha256').update(JSON.stringify(visible)).digest('hex');
}

export function telegramMarkupCaptionIdentity(markup: string) {
  const [text, entities] = parseTelegramHtml(
    telegramHtmlToMtprotoHtml(telegramMarkupToHtml(markup)),
  );
  return telegramCaptionIdentity(text, entities);
}
