/**
 * One identity for the many ways the same link is written, so a client never
 * gets the same link twice: `https://t.me/+Abc`, `t.me/joinchat/Abc`,
 * `@News` and `telegram.me/news/` each collapse to one key.
 * Returns null when the text is not a link at all.
 */
export function normalizeClientLink(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  const handle = /^@([a-z\d_]{4,32})$/i.exec(raw);
  if (handle) return `t.me/${handle[1].toLowerCase()}`;
  const resolve = /^tg:\/\/resolve\?(.+)$/i.exec(raw);
  if (resolve) {
    // Everything but the name stays: `start`, `post` and the like lead elsewhere.
    const query = new URLSearchParams(resolve[1]);
    const domain = query.get('domain') ?? '';
    if (/^[a-z\d_]{4,32}$/i.test(domain)) {
      const post = query.get('post');
      query.delete('domain');
      query.delete('post');
      const rest = query.toString();
      return `t.me/${domain.toLowerCase()}${post ? `/${post}` : ''}${rest ? `?${rest}` : ''}`;
    }
  }
  const join = /^tg:\/\/join\?invite=([\w-]+)/i.exec(raw);
  if (join) return `t.me/+${join[1]}`;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || !url.hostname.includes('.')) return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const path = url.pathname.replace(/\/+$/, '');
  if (host === 't.me' || host === 'telegram.me' || host === 'telegram.dog') {
    // Invite hashes are case-sensitive; usernames are not.
    const invite = /^\/(?:\+|joinchat\/)([\w-]+)$/.exec(path);
    if (invite) return `t.me/+${invite[1]}`;
    const [, name = '', ...rest] = path.split('/');
    if (!name) return null;
    const tail = rest.length ? `/${rest.join('/')}` : '';
    return `t.me/${name.toLowerCase()}${tail}${url.search}`;
  }
  return `${host}${path}${url.search}`;
}

/** The link as it is opened and shown: with a scheme, otherwise untouched. */
export function clientLinkHref(input: string): string {
  const raw = input.trim();
  const handle = /^@([a-z\d_]{4,32})$/i.exec(raw);
  if (handle) return `https://t.me/${handle[1]}`;
  return /^[a-z][a-z\d+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
}
