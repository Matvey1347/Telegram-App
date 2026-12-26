"use client";

import type { ReactNode } from "react";
import type {
  DashboardComparison,
  DashboardHeadlineMoney,
  DisplayMoney,
} from "@telegram-system/shared";
import { Amount } from "@/components/ui/v2/amount";
import type { DashboardSummary } from "@/lib/api";
import { useOptionalI18n } from "@/providers/i18n-provider";
import {
  channelRecovery,
  shownOperatingResult,
} from "../dashboard-cash-difference";
import styles from "./analytics-v2.module.css";

const exact = (money: DisplayMoney) => <Amount money={money} />;

export function requestsText(count: number, ru: boolean) {
  const number = count.toLocaleString(ru ? "ru-RU" : "en-US");
  if (!ru) return `${number} ${count === 1 ? "request" : "requests"}`;
  const form = new Intl.PluralRules("ru").select(count);
  return `${number} ${form === "one" ? "заявка" : form === "few" ? "заявки" : "заявок"}`;
}

/** Revenue minus expenses with the figures behind it. The whole card needs finance access, as in the classic design. */
export function AnalyticsResult({
  data,
  comparison,
}: {
  data: DashboardSummary;
  comparison?: DashboardComparison;
}) {
  const ru = useOptionalI18n()?.locale === "ru";
  const currency = data.primaryCurrency ?? "USD";
  const result = shownOperatingResult(data);
  if (!result) return null;
  const earned = data.advertisingRevenueForPeriod;
  const spent = data.cashFlowForPeriod?.expenses;
  const recovery = channelRecovery(comparison?.periods[0]?.overall);
  const noData = ru ? "Нет данных" : "No data";
  const rows: [string, ReactNode][] = [];
  if (earned !== undefined)
    rows.push([
      ru ? "Заработано с рекламы" : "Ad revenue earned",
      exact(
        data.displayMoney?.advertisingRevenue ?? {
          amount: String(earned),
          currency,
        },
      ),
    ]);
  if (spent !== undefined)
    rows.push([
      ru ? "Расходы" : "Expenses",
      exact(
        data.displayMoney?.cashFlow?.expenses ?? {
          amount: String(spent),
          currency,
        },
      ),
    ]);
  if (comparison) {
    rows.push([
      ru ? "Отписки" : "Unsubscribes",
      recovery
        ? recovery.unsubscribed.toLocaleString(ru ? "ru-RU" : "en-US")
        : noData,
    ]);
    rows.push([
      ru ? "Чтобы вернуть людей" : "To win people back",
      recovery?.requests != null && recovery.cost != null ? (
        <>
          {requestsText(recovery.requests, ru)},{" "}
          {exact({
            amount: String(recovery.cost),
            currency: comparison.currency,
          })}
        </>
      ) : (
        noData
      ),
    ]);
  }
  const amount = Number(result.amount);
  return (
    <section
      className={styles.card}
      aria-label={ru ? "Выручка минус расходы" : "Revenue minus expenses"}
    >
      <p className={styles.caption}>
        {ru ? "Выручка минус расходы" : "Revenue minus expenses"}
      </p>
      <p
        className={styles.huge}
        data-tone={amount < 0 ? "bad" : amount > 0 ? "good" : undefined}
      >
        {amount < 0 && "−"}
        {exact({ ...result, amount: String(Math.abs(amount)) })}
      </p>
      <dl className={styles.rows}>
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

const PARTS = ["var(--color-blue-500)", "var(--color-amber-500)"];

function SplitCard({
  title,
  parts,
}: {
  title: string;
  parts: { label: string; money: DisplayMoney }[];
}) {
  const ru = useOptionalI18n()?.locale === "ru";
  const values = parts.map(({ money }) => Number(money.amount));
  const total = values.reduce((sum, value) => sum + value, 0);
  // Shares of a sum with a negative part (a withdrawal) would lie, so only amounts are shown then.
  const shares = total > 0 && values.every((value) => value >= 0);
  const missingRate = parts.find(({ money }) => money.rateUnavailable);
  const percent = new Intl.NumberFormat(ru ? "ru-RU" : "en-US", {
    maximumFractionDigits: 1,
  });
  return (
    <section className={styles.block}>
      <h2>{title}</h2>
      <div className={styles.card}>
        <p className={styles.total}>
          {exact({
            ...(missingRate ?? parts[0]).money,
            amount: String(Math.round(total * 100) / 100),
          })}
        </p>
        <div className={styles.split} aria-hidden>
          {shares ? (
            values.map(
              (value, index) =>
                value > 0 && (
                  <span
                    key={index}
                    style={{ flex: `${value} 1 0`, background: PARTS[index] }}
                  />
                ),
            )
          ) : (
            <span style={{ flex: 1 }} />
          )}
        </div>
        <dl className={styles.rows}>
          {parts.map(({ label, money }, index) => (
            <div key={label}>
              <dt>
                <span
                  className={styles.dot}
                  style={{ background: PARTS[index] }}
                />
                {label}
              </dt>
              <dd>
                {exact(money)}{" "}
                {shares && (
                  <small>
                    {percent.format((100 * values[index]) / total)}%
                  </small>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

export function AnalyticsSplits({
  mix,
}: {
  mix: NonNullable<DashboardHeadlineMoney["financeMix"]>;
}) {
  const ru = useOptionalI18n()?.locale === "ru";
  return (
    <>
      <SplitCard
        title={ru ? "Все расходы" : "All spending"}
        parts={[
          { label: ru ? "Каналы" : "Channels", money: mix.channelExpenses },
          {
            label: ru ? "Всё остальное" : "Everything else",
            money: mix.otherExpenses,
          },
        ]}
      />
      <SplitCard
        title={ru ? "Внесённый капитал" : "Capital contributions"}
        parts={[
          { label: ru ? "Инвестиции" : "Investments", money: mix.investments },
          {
            label: ru ? "Реинвестиции" : "Reinvestments",
            money: mix.reinvestments,
          },
        ]}
      />
    </>
  );
}
