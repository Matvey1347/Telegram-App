/** Link counters are snapshots, so their sum and any balance remain provisional. */
export function calculatePostcardResult(input: {
  links: Array<{ id: string; requests: number | null }>;
  departures: number | null;
  complete: boolean;
}) {
  const links = new Map(input.links.map((link) => [link.id, link.requests]));
  const values = [...links.values()];
  const requests = values.length && values.every((value) => value != null)
    ? values.reduce<number>((total, value) => total + (value ?? 0), 0)
    : null;
  return {
    requests,
    departures: input.departures,
    difference: requests == null || input.departures == null ? null : requests - input.departures,
    admitted: null,
    preliminary: true,
    complete: input.complete && requests != null && input.departures != null,
  };
}
