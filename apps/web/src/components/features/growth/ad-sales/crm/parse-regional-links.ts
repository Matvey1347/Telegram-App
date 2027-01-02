import { normalizeClientLink } from "@telegram-system/shared";

type NamedLink = { name: string; url: string };

// A username counts only at the end of its entry: a heading may mention one in the middle of a sentence.
const linkPattern = /(?:https?:\/\/|tg:\/\/|(?:www\.)?[a-z\d][\w.-]*\.[a-z]{2,}\/)[^\s|]+|@\w+(?=[\s,;]*(?:\||$))/gi;

const withoutSeparators = (text: string) => text.replace(/^[\s\-–—:,;|]+|[\s\-–—:,;|]+$/g, "");

/** The links of one line with their names, and whatever follows the last one. The name may also stand after its link: "link - name". */
function splitLine(line: string) {
  const urls: string[] = [];
  const texts: string[] = [];
  let from = 0;
  for (const match of line.matchAll(linkPattern)) {
    const url = match[0].replace(/[,;]+$/, "");
    if (!normalizeClientLink(url)) continue;
    urls.push(url);
    texts.push(line.slice(from, match.index));
    from = match.index + match[0].length;
  }
  texts.push(line.slice(from));
  const nameAfter = urls.length > 0 && !withoutSeparators(texts[0]) && /^\s*[-–—:]\s*[^\s|]/.test(texts[1]);
  const names = texts.map(withoutSeparators);
  return {
    entries: urls.map((url, i): NamedLink => ({ name: names[nameAfter ? i + 1 : i], url })),
    rest: nameAfter ? "" : names[urls.length],
  };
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
