import { normalizeClientLink } from '@telegram-system/shared';

const LINK =
  /(?<![\w./-])(__)?((?:https?:\/\/|tg:\/\/|(?:t\.me|telegram\.me|telegram\.dog)\/)[^\s"'<>()[\]*|`\\]+)/gi;

export function postLink(value: string) {
  const url = value.trim();
  if (/^tg:\/\/join/i.test(url) && !/^tg:\/\/join\?invite=[\w-]+$/i.test(url))
    return null;
  return normalizeClientLink(url);
}

/** Every link written anywhere in a post: its text, its buttons, its text links. */
export function linksIn(value: unknown, found: string[] = []): string[] {
  if (typeof value === 'string') {
    for (const [, italic, raw] of value.matchAll(LINK)) {
      let url = raw.replace(/(?:~~|[.,!?;:»”…])+$/, '');
      // Only a paired italic marker is formatting. Invite hashes can end in underscores.
      if (italic && url.endsWith('__')) url = url.slice(0, -2);
      const link = postLink(url);
      if (link) found.push(link);
    }
  } else if (value && typeof value === 'object')
    for (const item of Object.values(value)) linksIn(item, found);
  return found;
}
