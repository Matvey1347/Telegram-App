"use client";

import type {
  DashboardIntakeChannel,
  DashboardIntakeTest,
} from "@telegram-system/shared";
import { Star } from "lucide-react";
import { ErrorState, Skeleton } from "@/components/ui/primitives";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { intakeLeaders, type IntakeWindowKey } from "./dashboard-intake-rank";
import { TestFold } from "./dashboard-test-fold";
import { useIntakeTest } from "./use-dashboard-theories";

const WINDOWS: Array<{ key: IntakeWindowKey; ru: string; en: string }> = [
  {
    key: "day1",
    ru: "Первые 24 часа после",
    en: "First 24 hours after",
  },
  { key: "day2", ru: "Первые 48 часов после", en: "First 48 hours after" },
  { key: "day3", ru: "Первые 72 часа после", en: "First 72 hours after" },
];

function WindowTable({
  data,
  windowKey,
  ru,
}: {
  data: DashboardIntakeTest;
  windowKey: IntakeWindowKey;
  ru: boolean;
}) {
  const locale = ru ? "ru-RU" : "en-US";
  const num = (n: number | null | undefined) =>
    n == null ? "—" : new Intl.NumberFormat(locale).format(n);
  const lead = intakeLeaders(
    data.channels.filter((c) => c.dataComplete),
    windowKey,
  );
  const label = WINDOWS.find((w) => w.key === windowKey)!;
  const cell = (
    c: DashboardIntakeChannel,
    metric:
      | "accepted"
      | "views"
      | "reactions"
      | "left"
      | "totalLeft"
      | "remaining",
  ) => {
    const w = c[windowKey];
    if (!c.dataComplete)
      return (
        <td key={metric} className="px-2 py-2 text-right text-neutral-500">
          {metric === "accepted"
            ? ru
              ? "данные неполные"
              : "incomplete data"
            : "—"}
        </td>
      );
    const best =
      !lead.provisional &&
      (metric === "views" || metric === "reactions" || metric === "left") &&
      lead[metric] === c.id;
    return (
      <td
        key={metric}
        className={`px-2 py-2 text-right tabular-nums ${best ? "font-semibold text-emerald-300" : "text-neutral-200"}`}
      >
        {best && (
          <Star
            size={12}
            aria-label={ru ? "лучший" : "best"}
            className="mr-1 inline"
          />
        )}
        {num(w?.[metric])}
      </td>
    );
  };
  const headings = ru
    ? [
        "Канал",
        "Принято",
        "Просмотры",
        "Реакции",
        "Отписки когорты",
        "Отписки по учтённым входам",
        "Осталось",
      ]
    : [
        "Channel",
        "Accepted",
        "Views",
        "Reactions",
        "Cohort left",
        "Left from tracked joins",
        "Remaining",
      ];
  return (
    <div className="space-y-1">
      <h4 className="text-sm font-medium text-neutral-300">
        {`${ru ? label.ru : label.en} ${ru ? "первого впуска" : "the first admission"}${lead.provisional ? (ru ? " — идёт, итог не подведён" : " — running, no result yet") : ""}`}
      </h4>
      <div className="overflow-auto rounded-lg border border-neutral-800">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-neutral-900 text-xs text-neutral-400">
            <tr>
              {headings.map((h, i) => (
                <th
                  scope="col"
                  key={h}
                  className={`px-2 py-2 font-medium ${i ? "text-right" : "text-left"}`}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-800">
            {data.channels.map((c) => (
              <tr
                key={c.id}
                className={
                  !lead.provisional && lead.overall === c.id
                    ? "bg-emerald-950/30"
                    : undefined
                }
              >
                <th
                  scope="row"
                  className="px-2 py-2 text-left font-medium text-neutral-200"
                >
                  <span className="flex items-center gap-2">
                    <IconAvatar
                      icon={c.avatarPresentation}
                      label={c.title}
                      decorative
                      size="sm"
                    />
                    <span className="break-words">{c.title}</span>
                  </span>
                </th>
                {(
                  [
                    "accepted",
                    "views",
                    "reactions",
                    "left",
                    "totalLeft",
                    "remaining",
                  ] as const
                ).map((m) => cell(c, m))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Main figures of a channel: how many of the accepted stayed, how many left, the views. */
function ChannelResult({ channel, ru }: { channel: DashboardIntakeChannel; ru: boolean }) {
  // The widest window there is. The API stops at seven days, so a finished week no longer grows.
  const latest = channel.week ?? channel.day3 ?? channel.day2 ?? channel.day1;
  if (!channel.dataComplete || !latest) return null;
  const num = (n: number | null) =>
    n == null ? "—" : new Intl.NumberFormat(ru ? "ru-RU" : "en-US").format(n);
  return (
    <>
      <span className="block tabular-nums text-neutral-200">
        {ru
          ? `Осталось ${num(latest.remaining)} из ${num(latest.accepted)}`
          : `${num(latest.remaining)} of ${num(latest.accepted)} stayed`}
      </span>
      <span className="block text-xs tabular-nums text-neutral-400">
        {[
          `${ru ? "вышло" : "left"} ${num(latest.left)}`,
          `${ru ? "просмотры" : "views"} ${num(latest.views)}`,
          channel.week?.complete && (ru ? "итог за 7 дней" : "result of 7 days"),
        ].filter(Boolean).join(" · ")}
      </span>
    </>
  );
}

/** Compare channels after each reaches the API sample. The window tables open on click. */
export function IntakeTest({ ru }: { ru: boolean }) {
  const query = useIntakeTest();
  const data = query.data;
  return (
    <div className="w-full space-y-3">
      <h3 className="font-medium text-neutral-200">
        {data
          ? ru
            ? `Тест: впуск ${data.sample} заявок`
            : `Test: Admit ${data.sample} requests`
          : ru
            ? "Тест впуска заявок"
            : "Admission test"}
      </h3>
      {query.isLoading ? (
        <Skeleton className="h-32 w-full" />
      ) : query.isError ? (
        <ErrorState
          text={
            ru
              ? "Не удалось загрузить тест впуска"
              : "Could not load the intake test"
          }
          onRetry={() => void query.refetch()}
        />
      ) : data ? (
        <>
          <ul className="grid gap-2 sm:grid-cols-3">
            {data.channels.map((c) => (
              <li
                key={c.id}
                className="flex items-center gap-2 rounded-lg border border-neutral-800 p-2 text-sm"
              >
                <IconAvatar
                  icon={c.avatarPresentation}
                  label={c.title}
                  decorative
                  size="sm"
                />
                <span className="min-w-0">
                  <span className="block break-words font-medium text-neutral-200">
                    {c.title}
                  </span>
                  <span className="block text-xs text-neutral-400">
                    {c.dataComplete
                      ? `${ru ? "Впущено" : "Admitted"}: ${c.admitted} / ${data.sample}`
                      : `${ru ? "Впущено" : "Admitted"}: ${ru ? "данные неполные" : "incomplete data"} (${c.admitted} / ${data.sample})`}
                  </span>
                  <ChannelResult channel={c} ru={ru} />
                </span>
              </li>
            ))}
          </ul>
          <TestFold title={ru ? "Подробно: 24, 48 и 72 часа" : "Details: 24, 48 and 72 hours"}>
            <p className="text-xs text-neutral-400">
              {`${ru ? "Отсчёт с" : "Counting from"} ${data.since.slice(0, 16).replace("T", " ")} UTC`}
            </p>
            {data.channels.some((c) => c.firstAt) &&
              WINDOWS.map(({ key }) => (
                <WindowTable key={key} data={data} windowKey={key} ru={ru} />
              ))}
            <p className="text-xs text-neutral-400">
              {ru
                ? "Методика: окна считаются от первого впуска канала по всем принятым с начала отсчёта: в каждое окно входят принятые к его концу, число — в колонке «Принято», принято = вышло + осталось. Просмотры и реакции — все посты канала в окне, без привязки к впущенным подписчикам. «Отписки когорты» — ушедшие из принятых, «Отписки по учтённым входам» — ушедшие из всех, чьи входы по заявкам или ссылкам были учтены (не все подписчики канала), «Осталось» — принятые, кто ещё в канале. Пока окно идёт, звёзды и победитель не ставятся; потом звезда — лучший показатель, общий победитель — по числу звёзд, при равенстве по просмотрам. Канал с числом принятых меньше половины выборки помечен «данные неполные» и в сравнение не входит. Прочерк — данных нет."
                : "Method: windows start at the channel's first admission and cover everyone accepted since the start: each window counts those accepted by its end, see the Accepted column, accepted = left + remaining. Views and reactions are all channel posts in the window, not tied to the admitted subscribers. Cohort left = accepted who left, Left from tracked joins = those who left among everyone with a tracked request or link join (not all subscribers), Remaining = accepted still in the channel. While a window is running there are no stars or winner; afterwards a star marks the best value, the overall winner has the most stars, ties go to views. A channel with fewer accepted than half the sample is marked incomplete data and left out of the comparison. A dash means no data."}
            </p>
          </TestFold>
        </>
      ) : null}
    </div>
  );
}
