export type AudiencePriceComparison = {
  offered: number;
  internal: number;
  external: number;
};

export function resolveConflictingAudience(
  priceSide: 'внут' | 'внеш' | null,
  internalAt: Date,
  externalAt: Date,
): 'внут' | 'внеш' | null {
  if (priceSide) return priceSide;
  // Simultaneous assignments have no later side; choose deterministically.
  if (internalAt.getTime() === externalAt.getTime()) return 'внут';
  return internalAt > externalAt ? 'внут' : 'внеш';
}

type PricedChannel = {
  title: string;
  internal: number;
  external: number;
  currency: string;
};

function amountInCurrency(line: string, currency: string): number | null {
  const amounts = [
    ...line.matchAll(
      /(\d{1,3}(?:[ \u00a0]\d{3})+|\d+)(?:[.,](\d{1,2}))?\s*(грн|гривень|uah|usd|eur|\$|€)/giu,
    ),
  ];
  if (amounts.length !== 1) return null;
  const [, integer, fraction, unit] = amounts[0];
  const actual = /^(грн|гривень|uah)$/iu.test(unit)
    ? 'UAH'
    : /^(usd|\$)$/iu.test(unit)
      ? 'USD'
      : 'EUR';
  if (actual !== currency.toUpperCase()) return null;
  return Number(
    integer.replace(/[ \u00a0]/g, '') + (fraction ? `.${fraction}` : ''),
  );
}

/** Extract only unambiguous channel/price pairs with an explicit currency. */
export function pricesFromOffer(
  text: string,
  channels: readonly PricedChannel[],
  includePackage = true,
  allTitles: readonly string[] = channels.map((channel) => channel.title),
): AudiencePriceComparison[] {
  const found: AudiencePriceComparison[] = [];
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const normalized = line.toLocaleLowerCase('uk');
    const matches = allTitles.filter(
      (title) =>
        title.trim().length >= 3 &&
        normalized.includes(title.trim().toLocaleLowerCase('uk')),
    );
    if (matches.length !== 1) continue;
    const channel = channels.find((item) => item.title === matches[0]);
    if (!channel) continue;
    if (seen.has(channel.title)) return [];
    const offered = amountInCurrency(line, channel.currency);
    if (offered === null) continue;
    found.push({
      offered,
      internal: channel.internal,
      external: channel.external,
    });
    seen.add(channel.title);
  }
  if (
    !found.length &&
    includePackage &&
    channels.length &&
    channels.every((channel) => channel.currency === channels[0].currency)
  ) {
    const packageLines = text
      .split(/\r?\n/)
      .filter((line) =>
        /(?:всіх|усіх|всех|all)\s+(?:наших\s+|моїх\s+|моих\s+)?(?:канал|channels)/iu.test(
          line,
        ),
      );
    const offered =
      packageLines.length === 1
        ? amountInCurrency(packageLines[0], channels[0].currency)
        : null;
    if (offered !== null)
      return [
        {
          offered,
          internal: channels.reduce(
            (sum, channel) => sum + channel.internal,
            0,
          ),
          external: channels.reduce(
            (sum, channel) => sum + channel.external,
            0,
          ),
        },
      ];
  }
  return found;
}

/** Classify only complete, comparable offers that are reasonably close to a price. */
export function classifyAudiencePrice(
  prices: readonly AudiencePriceComparison[],
): 'внут' | 'внеш' | null {
  if (
    !prices.length ||
    prices.some(
      (row) =>
        ![row.offered, row.internal, row.external].every(
          (amount) => Number.isFinite(amount) && amount > 0,
        ),
    )
  )
    return null;
  const internal = prices.reduce(
    (sum, row) => sum + Math.abs(row.offered - row.internal),
    0,
  );
  const external = prices.reduce(
    (sum, row) => sum + Math.abs(row.offered - row.external),
    0,
  );
  const offered = prices.reduce((sum, row) => sum + row.offered, 0);
  if (internal === external || Math.min(internal, external) / offered > 0.5)
    return null;
  return internal < external ? 'внут' : 'внеш';
}
