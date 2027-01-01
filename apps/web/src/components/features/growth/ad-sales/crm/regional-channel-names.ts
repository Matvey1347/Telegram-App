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
