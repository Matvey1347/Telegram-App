import { channelName } from "@/lib/channel-name";

/** Keep at least one word from each title; the shared prefix is only a suggestion. */
export function regionsFromChannelTitles(titles: string[]): string[] {
  if (titles.length < 2) return titles.map(title => title.trim());
  const words = titles.map(title => title.trim().split(/\s+/));
  let common = 0;
  while (words.every(parts => parts.length > common + 1 && parts[common].toLocaleLowerCase() === words[0][common].toLocaleLowerCase())) common++;
  let suffix = 0;
  while (words.every(parts => parts.length > common + suffix + 1 && parts[parts.length - suffix - 1].toLocaleLowerCase() === words[0][words[0].length - suffix - 1].toLocaleLowerCase())) suffix++;
  return words.map(parts => parts.slice(common, parts.length - suffix).join(" "));
}

export function defaultRegionalChannel(regions: string[]): number {
  const kyiv = regions.findIndex(region => /^(?:київ|киев|kyiv|kiev)$/iu.test(region.trim()));
  return kyiv < 0 ? 0 : kyiv;
}

/** A grid has no name of its own: it is the words most of its channels share, else its main (first) channel. */
export function regionalGridName(titles: string[]): string {
  const words = titles.map(title => channelName(title).split(/[\s|]+/).filter(word => /[\p{L}\p{N}]/u.test(word)));
  const count = new Map<string, number>();
  for (const parts of words) for (const word of new Set(parts.map(part => part.toLocaleLowerCase()))) count.set(word, (count.get(word) ?? 0) + 1);
  const shared = titles.length < 2 ? [] : words.map(parts => parts.filter(part => count.get(part.toLocaleLowerCase())! > titles.length / 2));
  return shared.find(parts => parts.length)?.join(" ") || channelName(titles[0]);
}
