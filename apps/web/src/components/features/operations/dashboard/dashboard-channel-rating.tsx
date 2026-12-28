"use client";

import { moneyLabel } from "@/lib/features/finance/currency-label";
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
                  {row.channelStatsHealth?.autoSyncEnabled && row.channelStatsHealth.isStale ? (
                    <p className="mt-2 text-xs text-amber-300">
                      {text("Данные канала устарели", "Channel data is stale")}
                    </p>
                  ) : null}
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
                        : row.hasMovement
                          ? text("Недостаточно данных для факторов рейтинга за выбранный период.", "Not enough data for rating factors in the selected period.")
                          : row.channelStatsSyncEnabled === false
                          ? text(
                              `Синхронизация статистики канала выключена. Включите её в настройках канала; нет дневных данных об отписках за ${data.periods[0].from} — ${data.periods[0].to}.`,
                              `Channel statistics sync is disabled. Enable it in the channel settings; no daily subscriber departure data for ${data.periods[0].from} — ${data.periods[0].to}.`,
                            )
                          : text(
                              `Нет дневных данных об отписках за период ${data.periods[0].from} — ${data.periods[0].to}.`,
                              `No daily subscriber departure data for ${data.periods[0].from} — ${data.periods[0].to}.`,
                            )}
                  </p>
                  {row.estimated.length > 0 && (
                    <p className="mt-1 text-xs text-amber-300">
                      {text(
                        "≈ Оценка по неполной истории: использованы ближайшие снимки или масштабирование доступных дней",
                        "≈ Estimated from incomplete history: nearby snapshots or scaled observed days are used",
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
                  <details className="mt-2 text-xs text-neutral-400">
                    <summary className="cursor-pointer text-neutral-300">
                      {text("Как посчитано", "How it is calculated")}
                    </summary>
                    <p className="mt-1">
                      {text("CPM карточки", "Card CPM")}:{" "}
                      {row.raw.cpm == null
                        ? "—"
                        : moneyLabel(row.raw.cpm, data.currency)}{" "}
                      ·{" "}
                      {text(
                        "расчётная цена размещения (CPM × охват / 1000)",
                        "estimated placement price (CPM × reach / 1000)",
                      )}
                      :{" "}
                      {row.raw.placementCost == null
                        ? "—"
                        : moneyLabel(row.raw.placementCost, data.currency)}
                    </p>
                    <p>
                      {row.raw.actualRequestPrice != null
                        ? text(
                            "Цена заявки канала (реклама за период) / цель CPA канала",
                            "Channel request price (period ads) / channel CPA target",
                          )
                        : text(
                            "Общая цена заявки дашборда / цель CPA канала",
                            "Dashboard-wide request price / channel CPA target",
                          )}
                      : {row.raw.actualRequestPrice ?? row.raw.requestPrice ?? "—"} /{" "}
                      {row.raw.targetCpa == null ? "—" : moneyLabel(String(row.raw.targetCpa), data.currency)}.{" "}
                      {row.raw.actualRequestPrice == null &&
                        text(
                          "По каналу нет измеренной цены заявки: рекламы с приходом за период нет.",
                          "No measured request price for this channel: no ads with joins in the period.",
                        )}
                    </p>
                    <p>
                      {text("Подписчики сейчас", "Current subscribers")}:{" "}
                      {row.raw.subscribers ?? "—"}.{" "}
                      {text(
                        "Размер аудитории — приблизительный признак ёмкости, а не измеренный лимит долива; 25 000 и выше = 100 баллов.",
                        "Audience size is a capacity proxy, not a measured traffic limit; 25,000 or more = 100 points.",
                      )}
                    </p>
                    <p>
                      {text("Баллы факторов / вес", "Factor points / weight")}:{" "}
                      {(
                        [
                          ["views", "Рост просмотров", "Views growth"],
                          [
                            "payback",
                            "Окупаемость замещения",
                            "Replacement payback",
                          ],
                          ["unsub", "Отписки", "Unsubscribes"],
                          ["price", "Цена замещения", "Replacement cost"],
                          ["placement", "CPM", "CPM"],
                          ["cpa", "Цена к цели", "Price vs target"],
                          ["capacity", "Ёмкость ≈", "Capacity ≈"],
                        ] as const
                      )
                        .map(
                          ([key, r, e]) =>
                            `${text(r, e)} ${row.parts[key] == null ? "—" : Math.round(row.parts[key]!)} / ${SCORE_WEIGHTS[key]}`,
                        )
                        .join(" · ")}
                      .{" "}
                      {text(
                        "Отсутствующие факторы исключаются, веса остальных пересчитываются.",
                        "Missing factors are excluded and remaining weights are rescaled.",
                      )}
                    </p>
                  </details>
                </li>
              );
            })}
          </ol>
        )}
        <p className="text-xs text-neutral-500">
          {text(
            `Оценка 0–100: взвешенное среднее доступных факторов. От ${MAIN_SCORE}: основной канал, ниже: докачивать переливом. Ёмкость приблизительна.`,
            `Score 0–100: weighted average of available factors. ${MAIN_SCORE}+ is a main channel, lower is overflow only. Capacity is approximate.`,
          )}
        </p>
      </div>
    </Card>
  );
}
