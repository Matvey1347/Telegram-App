/** Link counters are snapshots, so their sum and any balance remain provisional. */
export function calculatePostcardResult(input: {
  links: Array<{ id: string; pending: number | null }>;
  departures: number | null;
  complete: boolean;
}) {
  const links = new Map(input.links.map((link) => [link.id, link.pending]));
  const values = [...links.values()];
  const known = values.filter((value): value is number => value != null);
  const pending = known.length
    ? known.reduce((total, value) => total + value, 0)
    : null;
  const complete = input.complete && known.length === values.length && pending != null && input.departures != null;
  return {
    pending,
    knownLinks: known.length,
    totalLinks: values.length,
    departures: input.departures,
    difference: complete ? pending! - input.departures! : null,
    admitted: null,
    preliminary: true,
    complete,
  };
}
