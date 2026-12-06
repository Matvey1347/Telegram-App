export function stableCrossPromotionJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableCrossPromotionJson).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map(
        (key) =>
          `${JSON.stringify(key)}:${stableCrossPromotionJson(record[key])}`,
      )
      .join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}
