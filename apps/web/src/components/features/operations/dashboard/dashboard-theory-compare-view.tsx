import type { DashboardPostcardEvidence } from "@telegram-system/shared";
import {
  compareTheoryChannels,
  THEORY_CHANNEL_COUNT,
  THEORY_SAMPLE,
} from "./dashboard-theory-compare";

/** Test 2: three channels side by side, one verdict by the documented rule. */
export function ChannelComparison({
  period,
  ru,
}: {
  period: DashboardPostcardEvidence;
  ru: boolean;
}) {
  const channels = period.channels
    .filter((c) => c.vpJoined != null)
    .sort((a, b) => (b.vpJoined ?? 0) - (a.vpJoined ?? 0))
    .slice(0, THEORY_CHANNEL_COUNT);
  const result = compareTheoryChannels(channels);
  const locale = ru ? "ru-RU" : "en-US";
  const num = (n: number | null) =>
    n == null ? "—" : new Intl.NumberFormat(locale).format(n);
  const fixed = (n: number | null) =>
    n == null
      ? "—"
      : new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(n);
  const pct = (n: number | null) =>
    n == null
      ? "—"
      : new Intl.NumberFormat(locale, {
          style: "percent",
          maximumFractionDigits: 1,
        }).format(n);
  const winner = result.rows.find((r) => r.id === result.winnerId);
  const verdict = {
    incomplete: ru
      ? `Нужны данные по трём каналам (впущено, отписки, просмотры). Пока вывода нет.`
      : "Need joined, left and views for three channels. No verdict yet.",
    "below-sample": ru
      ? `Выборка неполная: в каждый канал нужно впустить минимум ${THEORY_SAMPLE} заявок. Вывода нет.`
      : `Sample too small: each channel needs at least ${THEORY_SAMPLE} admitted requests. No verdict.`,
    unequal: ru
      ? "Выборки не равны (разница больше 5%), сравнение не засчитывается."
      : "Samples are unequal (over 5% apart); comparison not counted.",
    ready: winner
      ? ru
        ? `Выгоднее ${winner.title}: больше всего впущенных остались подписчиками.`
        : `${winner.title} is more profitable: most admitted requests stayed subscribed.`
      : ru
        ? "Каналы равны по отдаче и просмотрам, вывода нет."
        : "Channels tie on return and views; no verdict.",
  }[result.status];
  const headings = ru
    ? ["Канал", "Впущено", "Просмотры на заявку", "Остались", "Отдача"]
    : ["Channel", "Admitted", "Views per request", "Kept", "Return"];
  return (
    <div className="space-y-2">
      <h3 className="font-medium text-neutral-200">
        {ru
          ? `Тест 2: три канала по ${THEORY_SAMPLE} заявок`
          : `Test 2: three channels, ${THEORY_SAMPLE} requests each`}
      </h3>
      <div className="overflow-auto rounded-lg border border-neutral-800">
        <table className="w-full min-w-[560px] text-sm">
          <thead className="bg-neutral-900 text-neutral-400">
            <tr>
              {headings.map((h, i) => (
                <th
                  scope="col"
                  key={h}
                  className={`px-3 py-3 font-medium ${i ? "text-right" : "text-left"}`}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-800">
            {result.rows.map((r) => (
              <tr key={r.id}>
                <th
                  scope="row"
                  className="px-3 py-3 text-left font-medium text-neutral-200"
                >
                  {r.title}
                </th>
                {[
                  num(r.admitted),
                  fixed(r.viewsPerAdmitted),
                  num(r.kept),
                  pct(r.retention),
                ].map((v, i) => (
                  <td
                    key={i}
                    className="px-3 py-3 text-right tabular-nums text-neutral-200"
                  >
                    {v}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p role="status" className="text-sm font-medium text-neutral-100">
        {verdict}
      </p>
      <p className="text-xs text-neutral-500">
        {ru
          ? `Правило: в зачёт идут только равные выборки (≥${THEORY_SAMPLE} впущенных в каждом, разница до 5%). Выигрывает канал с большей долей оставшихся (разрыв ≥1 п.п.); при ничьей решают просмотры на заявку.`
          : `Rule: only equal samples count (≥${THEORY_SAMPLE} admitted each, within 5%). Highest kept share wins (gap ≥1 pp); ties go to views per request.`}
      </p>
    </div>
  );
}
