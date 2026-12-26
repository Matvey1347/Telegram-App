"use client";

import { useState, type ReactNode } from "react";
import type { DashboardComparison } from "@telegram-system/shared";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { Amount } from "@/components/ui/v2/amount";
import { StatusPill } from "@/components/ui/v2/primitives";
import { useOptionalI18n } from "@/providers/i18n-provider";
import {
  conversionDeltaPoints,
  formatConversionPercent,
} from "../dashboard-bot-conversion";
import {
  scoreChannels,
  type ChannelPartKey,
  type ChannelScore,
} from "../dashboard-channel-score";
import styles from "./analytics-v2.module.css";

/** Share of join requests that came through the bot, against the previous period; null means no traffic access. */
export function AnalyticsBotRequests({ data }: { data: DashboardComparison }) {
  const ru = useOptionalI18n()?.locale === "ru";
  const locale = ru ? "ru-RU" : "en-US";
  const current = data.periods[0]?.botRequestConversion;
  if (!current) return null;
  const value = formatConversionPercent(current.conversion, locale);
  const points = conversionDeltaPoints(
    current,
    data.periods[1]?.botRequestConversion,
  );
  const delta = points == null ? null : Math.round(points * 10) / 10;
  const size = new Intl.NumberFormat(locale, {
    maximumFractionDigits: 1,
  }).format(Math.abs(delta ?? 0));
  const number = (n: number) => n.toLocaleString(locale);
  return (
    <section className={styles.block}>
      <h2>{ru ? "Заявки через бота" : "Requests through the bot"}</h2>
      <div className={styles.card}>
        <p className={styles.huge}>
          {value ?? (ru ? "Нет данных" : "No data")}
        </p>
        {value ? (
          <>
            <p
              className={styles.delta}
              data-tone={!delta ? undefined : delta > 0 ? "good" : "bad"}
            >
              {delta == null
                ? ru
                  ? "нет данных за прошлый период"
                  : "no previous-period data"
                : delta === 0
                  ? ru
                    ? "как в прошлом периоде"
                    : "same as the previous period"
                  : ru
                    ? `на ${size} п.п. ${delta > 0 ? "больше" : "меньше"} прошлого периода`
                    : `${size} pp ${delta > 0 ? "above" : "below"} the previous period`}
            </p>
            <p className={styles.caption}>
              {ru
                ? `${number(current.bot)} из ${number(current.total)} заявок пришли через бота`
                : `${number(current.bot)} of ${number(current.total)} requests came through the bot`}
              {current.since &&
                (ru
                  ? `. Данные с ${current.since.split("-").reverse().join(".")}`
                  : `. Data since ${current.since}`)}
            </p>
          </>
        ) : (
          <p className={styles.caption}>
            {ru
              ? "За выбранный период не было заявок."
              : "No join requests in the selected period."}
          </p>
        )}
      </div>
    </section>
  );
}

const TOP = 4;

/** The channel rating as a short list; a row opens the figures behind its score, the formula is in the detailed view. */
export function AnalyticsChannelRanking({
  data,
}: {
  data: DashboardComparison;
}) {
  const ru = useOptionalI18n()?.locale === "ru";
  const [all, setAll] = useState(false);
  const locale = ru ? "ru-RU" : "en-US";
  const number = (value: number, options?: Intl.NumberFormatOptions) =>
    new Intl.NumberFormat(locale, {
      maximumFractionDigits: 1,
      ...options,
    }).format(value);
  const percent = (value: number | null, signDisplay?: "exceptZero") =>
    value == null ? null : `${number(100 * value, { signDisplay })}%`;
  const figures = ({
    raw,
  }: ChannelScore): [ChannelPartKey, string, ReactNode][] => [
    [
      "views",
      ru ? "Просмотры" : "Views",
      percent(raw.viewsChange, "exceptZero"),
    ],
    [
      "payback",
      ru ? "Окупаемость" : "Payback",
      raw.payback == null ? null : `${number(raw.payback)}×`,
    ],
    ["unsub", ru ? "Отписки" : "Unsubscribes", percent(raw.unsubShare)],
    [
      "price",
      ru ? "Цена замещения на 1000" : "Replacement cost per 1,000",
      raw.costPer1000 == null ? null : (
        <Amount
          money={{ amount: String(raw.costPer1000), currency: data.currency }}
        />
      ),
    ],
  ];
  const rows = scoreChannels(data).filter((row) => row.score != null);
  return (
    <section className={styles.block}>
      <h2>{ru ? "Куда лить заявки" : "Where to send requests"}</h2>
      {rows.length === 0 && (
        <p className={styles.caption}>
          {ru
            ? "Для рейтинга пока не хватает данных за выбранный период."
            : "Not enough data for the rating in the selected period."}
        </p>
      )}
      <ol className={styles.rating}>
        {(all ? rows : rows.slice(0, TOP)).map((row) => (
          <li key={row.id}>
            <details>
              <summary>
                <span className={styles.avatar}>
                  <IconAvatar icon={row.avatar} label={row.title} decorative />
                </span>
                <span className={styles.name}>
                  {row.title}
                  {row.channelStatsHealth?.autoSyncEnabled &&
                    row.channelStatsHealth.isStale && (
                      <small>
                        {ru
                          ? "Данные канала устарели"
                          : "Channel data is stale"}
                      </small>
                    )}
                  <span className={styles.track} aria-hidden>
                    <span style={{ width: `${row.score}%` }} />
                  </span>
                </span>
                {row.rank === "best" && (
                  <StatusPill tone="paid" value={ru ? "лучший" : "best"} />
                )}
                {row.rank === "worst" && (
                  <StatusPill tone="error" value={ru ? "худший" : "worst"} />
                )}
                <b>
                  {row.estimated.length > 0 && "≈ "}
                  {row.score}
                </b>
              </summary>
              <dl className={styles.rows}>
                {figures(row).map(([key, label, value]) => (
                  <div key={key}>
                    <dt>{label}</dt>
                    <dd>
                      {value != null && row.estimated.includes(key) && "≈ "}
                      {value ?? "—"}
                    </dd>
                  </div>
                ))}
              </dl>
              {row.estimated.length > 0 && (
                <p className={styles.estimate}>
                  {ru
                    ? "≈ Оценка по неполной истории"
                    : "≈ Estimated from incomplete history"}
                </p>
              )}
            </details>
          </li>
        ))}
      </ol>
      {rows.length > TOP && (
        <button
          type="button"
          className={styles.more}
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all
            ? ru
              ? "Свернуть"
              : "Show less"
            : ru
              ? `Все каналы: ${rows.length}`
              : `All channels: ${rows.length}`}
        </button>
      )}
    </section>
  );
}
