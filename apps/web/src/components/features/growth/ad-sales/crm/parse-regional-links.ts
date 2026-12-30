import { normalizeClientLink } from "@telegram-system/shared";

type NamedLink = { name: string; url: string };

/** Parse a pasted list without silently dropping incomplete or repeated entries. */
export function parseRegionalLinks(text: string, existingUrls: string[] = []) {
  const links: NamedLink[] = [];
  const duplicates: NamedLink[] = [];
  const unrecognized: string[] = [];
  const seen = new Set(existingUrls.map(normalizeClientLink).filter(Boolean));
  let pending: string | undefined;

  for (const line of text.split(/\r?\n/).map(value => value.trim()).filter(Boolean)) {
    const match = /(?:https?:\/\/|tg:\/\/|(?:www\.)?[\w.-]+\.[a-z]{2,}\/|@)\S+$/i.exec(line);
    const url = match?.[0];
    const normalized = url && normalizeClientLink(url);
    if (!match || !url || !normalized) {
      if (pending) unrecognized.push(pending);
      pending = line;
      continue;
    }
    const inlineName = line.slice(0, match.index).replace(/[\s\-—:,]+$/, "").trim();
    if (pending && inlineName) unrecognized.push(pending);
    const name = inlineName || pending;
    pending = undefined;
    if (!name) {
      unrecognized.push(line);
      continue;
    }
    const entry = { name, url };
    if (seen.has(normalized)) duplicates.push(entry);
    else {
      seen.add(normalized);
      links.push(entry);
    }
  }
  if (pending) unrecognized.push(pending);
  return { links, duplicates, unrecognized };
}
