import type { DashboardPostcardEvidence } from "@telegram-system/shared";

export function EvidenceTable({
  periods,
  ru,
}: {
  periods: DashboardPostcardEvidence[];
  ru: boolean;
}) {
  const fmt = (n: number | null, signed = false) =>
    n == null
      ? "—"
      : new Intl.NumberFormat(ru ? "ru-RU" : "en-US", {
          signDisplay: signed ? "exceptZero" : "auto",
        }).format(n);
  const headings = ru
    ? [
        "Период / канал",
        "На старте",
        "Вступили · бот",
        "Отписки · бот",
        "Вступили · ВП",
        "Отписки · ВП",
        "В конце",
        "Изменение",
      ]
    : [
        "Period / channel",
        "At start",
        "Joined · bot",
        "Left · bot",
        "Joined · VP",
        "Left · VP",
        "At end",
        "Change",
      ];
  const hasRows = periods.some((p) => p.channels.length);
  if (!hasRows)
    return (
      <p className="text-sm text-neutral-500">
        {ru
          ? "Нет подтверждённых наблюдений по каналам."
          : "No confirmed observations for the selected channels."}
      </p>
    );
  return (
    <div className="max-h-[480px] overflow-auto rounded-lg border border-neutral-800">
      <table className="w-full min-w-[800px] text-sm">
        <thead className="sticky top-0 z-10 bg-neutral-900 text-neutral-400">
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
          {periods.map((period) => (
            <EvidencePeriodRows
              key={period.from}
              period={period}
              fmt={fmt}
              ru={ru}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EvidencePeriodRows({
  period,
  fmt,
  ru,
}: {
  period: DashboardPostcardEvidence;
  fmt: (n: number | null, signed?: boolean) => string;
  ru: boolean;
}) {
  return (
    <>
      <tr className="bg-neutral-900/70">
        <th
          scope="rowgroup"
          colSpan={8}
          className="px-3 py-2 text-left text-xs font-semibold text-neutral-300"
        >
          {period.from.slice(0, 10)} — {period.to.slice(0, 10)}
        </th>
      </tr>
      {period.channels.map((channel) => {
        const change =
          channel.startSubscribers == null || channel.endSubscribers == null
            ? null
            : channel.endSubscribers - channel.startSubscribers;
        return (
          <tr key={channel.id}>
            <th
              scope="row"
              className="max-w-[240px] px-3 py-3 text-left font-medium text-neutral-200"
            >
              <span className="block">{channel.title}</span>
              <span className="block text-xs font-normal text-neutral-500">
                {channel.isPostcard
                  ? ru
                    ? "Листовки"
                    : "Postcards"
                  : ru
                    ? "Другие каналы"
                    : "Other channels"}
              </span>
            </th>
            {[
              channel.startSubscribers,
              channel.botJoined,
              channel.botLeft,
              channel.vpJoined,
              channel.vpLeft,
              channel.endSubscribers,
            ].map((n, i) => (
              <td
                key={i}
                className="px-3 py-3 text-right font-medium tabular-nums text-neutral-200"
              >
                {fmt(n)}
              </td>
            ))}
            <td
              className={`px-3 py-3 text-right font-semibold tabular-nums ${change == null ? "text-neutral-500" : change < 0 ? "text-rose-300" : "text-emerald-300"}`}
            >
              {fmt(change, true)}
            </td>
          </tr>
        );
      })}
    </>
  );
}
