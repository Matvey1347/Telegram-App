/** Key-order independent JSON, so a re-serialized form hashes the same. */
export function stableJson(value: unknown): string {
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    // The nested items of a validated body are DTO instances: their fields say
    // everything. A Map or a Set would read as `{}` and make two different
    // requests look identical.
    if (Object.prototype.toString.call(value) !== '[object Object]') {
      throw new TypeError('A job fingerprint must be plain JSON data');
    }
    const record = value as Record<string, unknown>;
    const entries = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}
