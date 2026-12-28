const positive = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

/** What one subscriber (join requests included) and one active reader cost. Null without money or people. */
export function audienceUnitCosts({ invested, subscribers, pending, active }: Record<"invested" | "subscribers" | "pending" | "active", unknown>) {
  const spent = positive(invested);
  const people = positive(subscribers) + positive(pending);
  const readers = positive(active);
  return {
    subscriber: spent && people ? spent / people : null,
    active: spent && readers ? spent / readers : null,
  };
}
