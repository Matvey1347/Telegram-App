"use client";

import type { DashboardComparison } from "@telegram-system/shared";
import { Card } from "@/components/ui/primitives";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { useOptionalI18n } from "@/providers/i18n-provider";
import {
  MAIN_SCORE,
  SCORE_WEIGHTS,
  scoreChannels,
  type ChannelScore,
} from "./dashboard-channel-score";

const pct = (n: number | null, locale: string) =>
  n == null
    ? "—"
    : new Intl.NumberFormat(locale, {
        style: "percent",
        maximumFractionDigits: 1,
        signDisplay: "exceptZero",
      }).format(n);

/** Rating of all channels for the selected period: where to send requests. */
export function DashboardChannelRating({
  data,
}: {
  data: DashboardComparison;
}) {
  const ru = useOptionalI18n()?.locale === "ru";
  const locale = ru ? "ru-RU" : "en-US";
  const rows = scoreChannels(data);
  const text = (r: string, e: string) => (ru ? r : e);
  const badge = (row: ChannelScore) =>
    row.rank === "best"
      ? {
          label: text("Лучший", "Best"),
          cls: "bg-emerald-900/60 text-emerald-200",
        }
      : row.rank === "worst"
        ? {
            label: text("Худший", "Worst"),
            cls: "bg-rose-900/60 text-rose-200",
          }
        : null;
  return (
    <Card>
      <div className="space-y-3 p-4">
        <h2 className="text-lg font-semibold">
          {text(
            "Рейтинг каналов: куда гнать заявки",
            "Channel rating: where to send requests",
          )}
        </h2>
        {rows.length === 0 ? (
          <p role="status" className="text-sm text-neutral-400">
            {text(
              "Для рейтинга пока не хватает данных за выбранный период: нужны охваты, доход и отписки каналов.",
              "Not enough data for the selected period: reach, revenue and unsubscribes are needed.",
            )}
          </p>
        ) : (
          <ol className="space-y-2">
            {rows.map((row) => {
              const b = badge(row);
              const bar =
                row.rank === "best"
                  ? "bg-emerald-500"
                  : row.rank === "worst"
                    ? "bg-rose-500"
                    : "bg-blue-500";
              return (
                <li
                  key={row.id}
                  className={`rounded-lg border p-3 ${row.rank === "best" ? "border-emerald-700" : row.rank === "worst" ? "border-rose-800" : "border-neutral-800"}`}
                >
                  <div className="flex items-center gap-2">
                    <IconAvatar
                      icon={row.avatar}
                      label={row.title}
                      decorative
                      size="sm"
                    />
                    <span className="min-w-0 flex-1 break-words font-medium text-neutral-100">
                      {row.title}
                    </span>
                    {b && (
                      <span className={`rounded px-2 py-0.5 text-xs ${b.cls}`}>
                        {b.label}
                      </span>
                    )}
                    <span className="text-lg font-semibold tabular-nums">
                      {row.score ?? "—"}
                    </span>
                  </div>
                  {row.score != null && (
                    <div
                      className="mt-2 h-1.5 overflow-hidden rounded bg-neutral-800"
                      aria-hidden="true"
                    >
                      <div
                        className={`h-full ${bar}`}
                        style={{ width: `${row.score}%` }}
                      />
                    </div>
                  )}
                  <p className="mt-2 text-sm text-neutral-300">
                    {row.klass === "main"
                      ? text(
                          "Основной: качать трафиком",
                          "Main: keep sending traffic",
                        )
                      : row.klass === "overflow"
                        ? text(
                            "Докачивать переливом",
                            "Top up with overflow only",
                          )
                        : text(
                            "Нет ни одного измерения за период: нет подписчиков, просмотров и отписок",
                            "No measurements for the period: no subscribers, views or unsubscribes",
                          )}
                  </p>
                  {row.estimated.length > 0 && (
                    <p className="mt-1 text-xs text-amber-300">
                      {text(
                        "≈ Оценка по неполной истории: недостающие дни и снимки масштабированы из имеющихся",
                        "≈ Estimated from incomplete history: missing days and snapshots are scaled from the available ones",
                      )}
                    </p>
                  )}
                  <p className="mt-1 text-xs text-neutral-400">
                    {text("Просмотры", "Views")}{" "}
                    {pct(row.raw.viewsChange, locale)} ·{" "}
                    {text("Окупаемость", "Payback")}{" "}
                    {row.raw.payback == null
                      ? "—"
                      : `${row.raw.payback.toFixed(1)}×`}{" "}
                    · {text("Отписки", "Unsubscribed")}{" "}
                    {pct(row.raw.unsubShare, locale).replace("+", "")} ·{" "}
                    {text("Цена замещения /1000", "Replacement cost /1000")}{" "}
                    {row.raw.costPer1000 == null
                      ? "—"
                      : Math.round(row.raw.costPer1000)}
                  </p>
                </li>
              );
            })}
          </ol>
        )}
        <p className="text-xs text-neutral-500">
          {text(
            `Оценка 0–100: рост просмотров ${SCORE_WEIGHTS.views}%, окупаемость ${SCORE_WEIGHTS.payback}%, доля отписок ${SCORE_WEIGHTS.unsub}%, цена замещения ${SCORE_WEIGHTS.price}%. От ${MAIN_SCORE}: основной канал, ниже: докачивать переливом. Нет части данных: вес перераспределяется, оценка считается по имеющимся.`,
            `Score 0–100: views growth ${SCORE_WEIGHTS.views}%, payback ${SCORE_WEIGHTS.payback}%, unsubscribe share ${SCORE_WEIGHTS.unsub}%, replacement cost ${SCORE_WEIGHTS.price}%. ${MAIN_SCORE}+ is a main channel, lower is overflow only. Missing parts are re-weighted.`,
          )}
        </p>
      </div>
    </Card>
  );
}
