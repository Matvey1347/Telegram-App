/** Operator override of an AI safety limit. 0 switches the limit off. */
export function aiSpendLimit(name: string, fallback: number) {
  const raw = process.env[name]?.trim();
  const value = raw ? Number(raw) : fallback;
  const limit = Number.isFinite(value) && value >= 0 ? value : fallback;
  return limit === 0 ? Infinity : limit;
}
