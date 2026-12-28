type FinanceSystemCategory = {
  key: string | null;
  name: string;
  isSystem: boolean;
};

const EXPECTED = [
  { key: 'investment', name: 'Investment' },
  { key: 'channel_advertising_revenue', name: 'Ad Sales' },
  { key: 'telegram_ad_sales_reversal', name: 'Telegram Ad Sales Reversal' },
  { key: 'advertising', name: 'Advertising' },
  { key: 'buy_channels', name: 'Buy Channels' },
  { key: 'salary', name: 'Salary' },
] as const;

export function financeSystemCategoriesReady(
  categories: FinanceSystemCategory[],
) {
  const legacyAdSales = categories.some(
    (category) =>
      category.key === 'telegram_ad_sales' ||
      category.name.trim().toLowerCase() === 'telegram ad sales',
  );
  const duplicateBuyChannels =
    categories.filter(
      (category) =>
        category.key === 'buy_channels' ||
        category.name.trim().toLowerCase() === 'buy channels',
    ).length > 1;
  if (legacyAdSales || duplicateBuyChannels) return false;

  const byKey = new Map(categories.map((category) => [category.key, category]));
  return EXPECTED.every((expected) => {
    const category = byKey.get(expected.key);
    return !!category && category.isSystem && category.name === expected.name;
  });
}
