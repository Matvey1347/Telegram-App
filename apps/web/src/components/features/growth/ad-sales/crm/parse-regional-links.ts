import { normalizeClientLink } from "@telegram-system/shared";

type NamedLink = { name: string; url: string };

// A username counts only at the end of its entry: a heading may mention one in the middle of a sentence.
const linkPattern = /(?:https?:\/\/|tg:\/\/|(?:www\.)?[a-z\d][\w.-]*\.[a-z]{2,}\/)[^\s|]+|@\w+(?=[\s,;]*(?:\||$))/gi;

/** The links of one line, each with the text written before it, and whatever follows the last one. */
function splitLine(line: string) {
  const entries: NamedLink[] = [];
  let from = 0;
  for (const match of line.matchAll(linkPattern)) {
    const url = match[0].replace(/[,;]+$/, "");
    if (!normalizeClientLink(url)) continue;
    const name = line.slice(from, match.index).replace(/^[\s|,;]+|[\s\-–—:,|]+$/g, "");
    entries.push({ name, url });
    from = match.index + match[0].length;
  }
  return { entries, rest: line.slice(from).replace(/^[\s|,;]+|[\s|,;]+$/g, "") };
}

/** Parse a pasted list without silently dropping incomplete or repeated entries. */
export function parseRegionalLinks(text: string, existingUrls: string[] = []) {
  const links: NamedLink[] = [];
  const duplicates: NamedLink[] = [];
  const unrecognized: string[] = [];
  const seen = new Set(existingUrls.map(normalizeClientLink).filter(Boolean));
  let pending: string | undefined;

  for (const line of text.split(/\r?\n/).map(value => value.trim()).filter(Boolean)) {
    const { entries, rest } = splitLine(line);
    if (!entries.length) {
      if (pending) unrecognized.push(pending);
      pending = line;
      continue;
    }
    if (pending && entries[0].name) unrecognized.push(pending);
    else if (pending) entries[0].name = pending;
    pending = undefined;
    for (const entry of entries) {
      const normalized = normalizeClientLink(entry.url);
      if (seen.has(normalized)) duplicates.push(entry);
      else {
        seen.add(normalized);
        links.push(entry);
      }
    }
    if (rest) unrecognized.push(rest);
  }
  if (pending) unrecognized.push(pending);
  return { links, duplicates, unrecognized };
}
