const record = (value: unknown) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

/** `slotLengthOrder`: for each publication slot of a day, in time order, the length ids it takes. */
export function readSlotLengthOrder(configuration: unknown): string[][] {
  const order = record(configuration)?.slotLengthOrder;
  if (!Array.isArray(order) || order.length > 24) return [];
  return order.map((step) =>
    Array.isArray(step)
      ? step.filter((id): id is string => typeof id === 'string' && id.length <= 100).slice(0, 12)
      : [],
  );
}

/** The wanted lengths per slot time. A day cut short (today) is aligned to the end of the order. */
export function wantedSlotLengths<Slot extends { scheduledAt: string }>(
  order: string[][],
  slots: Slot[],
  dayOf: (slot: Slot) => string,
) {
  const wanted = new Map<string, string[]>();
  if (!order.length) return wanted;
  const days = new Map<string, string[]>();
  for (const slot of slots)
    days.set(dayOf(slot), [...(days.get(dayOf(slot)) ?? []), slot.scheduledAt]);
  for (const times of days.values()) {
    const sorted = [...new Set(times)].sort();
    const skipped = Math.max(0, order.length - sorted.length);
    sorted.forEach((time, index) =>
      wanted.set(time, order[Math.min(skipped + index, order.length - 1)]),
    );
  }
  return wanted;
}

/** The length saved with a generated draft; older drafts are classified by their text. */
export function draftLengthId(configuration: unknown, modelUsage: unknown, text: string) {
  const saved = record(record(record(modelUsage)?.editorialMetadata)?.length)?.id;
  if (typeof saved === 'string') return saved;
  const body = [...text.replace(/\n+\[[^\n]*\]\(https:\/\/t\.me\/[^\n]*\)\s*$/, '').trim()].length;
  const lengths = record(configuration)?.lengths;
  if (!Array.isArray(lengths)) return undefined;
  const match = lengths.map(record).find((length) =>
    length && body >= Number(length.minCharacters ?? 0) &&
    (length.maxCharacters == null || body <= Number(length.maxCharacters)));
  return typeof match?.id === 'string' ? match.id : undefined;
}
