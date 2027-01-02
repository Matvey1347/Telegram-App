import type { LeadContact } from '@telegram-system/shared';
import type { LeadAudience } from './lead-audience-tag';
import {
  leadHash,
  normalizeLeadContact,
  normalizeLeadSource,
  strongLeadIdentity,
} from './lead-normalization';

/** The source that holds clients whose place is not kept as the agent's own one. */
export const COMMON_SEARCH_SOURCE_KEY = 'agent:client-search';

/** One client as the search agent reports it. Everything here is untrusted text. */
export type FoundClient = {
  title: string;
  audience: LeadAudience;
  product: string;
  niche: string;
  /** Whom to write to: @username, email, phone or an Instagram profile. */
  contact: string;
  /** What the client advertises. */
  link: string;
  pageUrl: string;
  sourceUrl: string;
  quote: string;
  /** The contact was seen on the page by our own request, not only by the model. */
  verified: boolean;
};

const DAY = 86_400_000;
const MAX_WAIT_DAYS = 30;
/** Runs start a little earlier or later each day; this keeps a daily source daily. */
const SLACK = 4 * 3_600_000;
export const nextSearchAt = (now: Date, emptyRuns: number) =>
  new Date(
    now.getTime() + Math.min(MAX_WAIT_DAYS, 2 ** emptyRuns) * DAY - SLACK,
  );

const VISIT_MARK = /^(?:utm.*|fbclid|gclid|yclid|igshid|mc_.*|_ga|ref|sid|phpsessid)$/i;
/** A page address without what changes from visit to visit. */
export function webAddress(value: string) {
  try {
    const url = new URL(value.trim());
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
      return null;
    const path = url.pathname.replace(/\/+$/, '');
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if (!host.includes('.')) return null;
    for (const name of [...url.searchParams.keys()])
      if (VISIT_MARK.test(name)) url.searchParams.delete(name);
    url.searchParams.sort();
    const page = `${path}${url.search}`;
    return { host, url: `https://${url.host.toLowerCase()}${page}`, key: `web:${host}${page}` };
  } catch {
    return null;
  }
}

/** Telegram channels keep the key monitored sources have, so one channel is one source. */
export function searchSource(value: string) {
  const web = webAddress(value);
  if (!web) return null;
  if (['t.me', 'telegram.me'].includes(web.host)) {
    const name = new URL(web.url).pathname.split('/').filter((part) => part && part !== 's')[0];
    try {
      const { normalizedKey, username, url } = normalizeLeadSource({
        type: 'TELEGRAM_CHANNEL',
        reference: `https://t.me/${name ?? ''}`,
      });
      return username
        ? { type: 'TELEGRAM_CHANNEL' as const, normalizedKey, username, url: url! }
        : null;
    } catch {
      return null;
    }
  }
  return web.url.length <= 500
    ? {
        type: 'APPROVED_EXTERNAL_SOURCE' as const,
        normalizedKey: web.key.length <= 200 ? web.key : `web:${leadHash(web.key)}`,
        username: null,
        url: web.url,
      }
    : null;
}

const contactType = (value: string): LeadContact['type'] =>
  /^@|^https?:\/\/t\.me\//i.test(value)
    ? 'TELEGRAM'
    : /^https?:\/\/(?:www\.)?instagram\.com\//i.test(value)
      ? 'INSTAGRAM'
      : /^https?:/i.test(value)
        ? 'WEBSITE'
        : 'PUBLIC_BUSINESS_CONTACT';
const line = (value: string, max: number) =>
  value.replace(/\s+/g, ' ').trim().slice(0, max);

/** Null when there is nobody to write to or the page cannot be named. */
export function foundClientRecord(client: FoundClient) {
  const page = webAddress(client.pageUrl);
  const source = searchSource(client.sourceUrl) ?? searchSource(client.pageUrl);
  const title = line(client.title, 300);
  const contact = client.contact.trim();
  const link = client.link.trim();
  if (!page || !source || !title || !contact) return null;
  // The contact stands on a line of its own, as the review of every lead expects.
  const text = [line(client.quote, 2000), `Контакт: ${contact}`, link]
    .filter(Boolean)
    .join('\n');
  const read = (value: string, role: LeadContact['role']) => {
    try {
      return normalizeLeadContact(
        {
          type: contactType(value),
          value,
          role,
          evidence: value,
          evidenceUrl: client.pageUrl.trim().slice(0, 500),
          evidenceSource: 'TEXT',
          purpose: 'PROJECT_CONTACT',
        },
        text,
      );
    } catch {
      return null;
    }
  };
  const person = read(contact, 'SALES_CONTACT');
  const identityKey = person && strongLeadIdentity([{ ...person, confirmed: true }]);
  if (!person || !identityKey || identityKey.length > 200) return null;
  const advertised = link && link !== contact ? read(link, 'ADVERTISED_DESTINATION') : null;
  return {
    title,
    source,
    text,
    person,
    identityKey,
    contacts: advertised ? [person, advertised] : [person],
    messageUrl: client.pageUrl.trim().slice(0, 500),
    messageId: leadHash([page.key, identityKey]),
    audience: client.audience,
    productName: line(client.product, 300),
    niche: line(client.niche, 300),
    verified: client.verified,
  };
}
export type FoundClientRecord = NonNullable<ReturnType<typeof foundClientRecord>>;
