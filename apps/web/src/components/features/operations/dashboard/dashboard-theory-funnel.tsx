import type { DashboardPostcardEvidence } from "@telegram-system/shared";

/** Test 1 detail: natural drift vs. what mutual promotion brought and kept. */
export function FunnelTable({
  period,
  ru,
}: {
  period: DashboardPostcardEvidence;
  ru: boolean;
}) {
  const channels = period.channels.filter((channel) => channel.isPostcard);
  if (!channels.length) return null;
  const locale = ru ? "ru-RU" : "en-US";
  const num = (n: number | null, signed = false) =>
    n == null
      ? "—"
      : new Intl.NumberFormat(locale, {
          signDisplay: signed ? "exceptZero" : "auto",
        }).format(n);
  const pct = (n: number | null) =>
    n == null
      ? "—"
      : new Intl.NumberFormat(locale, {
          style: "percent",
          maximumFractionDigits: 1,
        }).format(n);
  const headings = ru
    ? [
        "Листовки",
        "Без ВП (само по себе)",
        "Просмотры ВП",
        "Заявки от ВП",
        "Отписались из ВП",
        "Остались из ВП",
        "Просмотры → заявки",
        "Заявки → остались",
      ]
    : [
        "Postcards",
        "Without VP (natural)",
        "VP views",
        "VP requests",
        "Left from VP",
        "Kept from VP",
        "Views → requests",
        "Requests → kept",
      ];
  return (
    <div className="overflow-auto rounded-lg border border-neutral-800">
      <table className="w-full min-w-[800px] text-sm">
        <thead className="bg-neutral-900 text-neutral-400">
          <tr>
            {headings.map((heading, i) => (
              <th
                scope="col"
                key={heading}
                className={`whitespace-nowrap px-3 py-3 font-medium ${i ? "text-right" : "text-left"}`}
              >
                {heading}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-800">
          {channels.map(
            ({ id, title, vpViews, vpRequests, vpLeft, funnel }) => (
              <tr key={id}>
                <th
                  scope="row"
                  className="px-3 py-3 text-left font-medium text-neutral-200"
                >
                  {title}
                </th>
                {[
                  num(funnel.naturalChange, true),
                  num(vpViews),
                  num(vpRequests),
                  num(vpLeft),
                  num(funnel.vpRemaining),
                  pct(funnel.viewsToRequests),
                  pct(funnel.requestsToRemaining),
                ].map((value, i) => (
                  <td
                    key={i}
                    className="px-3 py-3 text-right font-medium tabular-nums text-neutral-200"
                  >
                    {value}
                  </td>
                ))}
              </tr>
            ),
          )}
        </tbody>
      </table>
    </div>
  );
}
