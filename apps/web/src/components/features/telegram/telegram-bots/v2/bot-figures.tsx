"use client";

import { useQuery } from "@tanstack/react-query";
import type {
  TelegramBotChannelAccessSummary,
  TelegramBotRuntimeEnvironment,
} from "@telegram-system/shared";
import { botBillingApi } from "@/lib/features/finance/bot-billing-api";
import { botBillingKeys } from "@/lib/query-keys";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { formatBillingMoney } from "../finance/finance-billing-format";

export type Figure = { label: string; value?: number | string; hint?: string };

/** Every number of a bot, visible at once: label on top, value under it. */
export function Figures({ label, items }: { label: string; items: Figure[] }) {
  return (
    <dl aria-label={label} className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
      {items.map((item) => (
        <div key={item.label} className="min-w-0">
          <dt className="text-[13px] text-neutral-500">{item.label}</dt>
          <dd className="text-[20px] font-[710] tabular-nums wrap-anywhere">
            {typeof item.value === "number" ? item.value.toLocaleString() : item.value ?? "—"}
            {item.hint ? <span className="block text-[13px] font-normal text-neutral-500">{item.hint}</span> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

const active30 = (count: number | undefined, ru: boolean) =>
  count === undefined ? undefined : ru ? `${count.toLocaleString()} активны за 30 дней` : `${count.toLocaleString()} active in 30 days`;

export function AudienceFigures({ registered, active }: { registered?: number; active?: number }) {
  const ru = useOptionalI18n()?.locale === "ru";
  return (
    <Figures
      label={ru ? "Аудитория бота" : "Bot audience"}
      items={[{ label: ru ? "Зарегистрировано" : "Registered", value: registered, hint: active30(active, ru) }]}
    />
  );
}

export function AccessFigures({ summary }: { summary: TelegramBotChannelAccessSummary }) {
  const ru = useOptionalI18n()?.locale === "ru";
  return (
    <Figures
      label={ru ? "Доступ к каналам" : "Channel access capabilities"}
      items={[
        { label: ru ? "Каналы" : "Channels", value: summary.totalChannels },
        { label: ru ? "Может публиковать" : "Can post", value: summary.canPost },
        { label: ru ? "Ссылки-приглашения" : "Invite links", value: summary.canManageInviteLinks },
        { label: ru ? "Статистика" : "Stats", value: summary.canViewStats },
      ]}
    />
  );
}

type Metrics = {
  registeredUsers?: number;
  activeUsers?: number;
  paidUsers?: number;
  activePaidUsers?: number;
};

const money = (rows: Array<{ currency: string | null; amountMinor: number }> | undefined) =>
  rows && (rows.map((row) => formatBillingMoney(row.amountMinor, row.currency)).join(" · ") || "0");

/** The numbers the classic card and its dashboard show, for the chosen bot version. */
export function FinanceFigures({ botId, environment, metrics }: {
  botId: string;
  environment: TelegramBotRuntimeEnvironment;
  metrics?: Metrics;
}) {
  const ru = useOptionalI18n()?.locale === "ru";
  const overview = useQuery({
    queryKey: botBillingKeys.overview(botId, environment),
    queryFn: () => botBillingApi.overview(botId, environment),
  });
  const data = overview.data?.analytics;
  // The overview is read when the card opens; the list numbers may be older and only fill the wait.
  const registered = data?.registeredUsers ?? metrics?.registeredUsers;
  const paid = data?.paidUsers ?? metrics?.paidUsers;
  const conversion = registered === undefined || paid === undefined
    ? undefined
    : `${(registered ? (paid / registered) * 100 : 0).toFixed(1)}%`;
  return (
    <>
      <Figures
        label={ru ? "Показатели бота" : "Bot metrics"}
        items={[
          { label: ru ? "Зарегистрировано" : "Registered", value: registered, hint: active30(metrics?.activeUsers, ru) },
          { label: ru ? "Оплатили" : "Paid", value: paid, hint: active30(metrics?.activePaidUsers, ru) },
          { label: ru ? "Конверсия" : "Conversion", value: conversion },
          { label: ru ? "Активные подписки" : "Active subscriptions", value: data?.activeSubscriptions },
          { label: ru ? "Без подписки" : "Without subscription", value: data?.freeUsers },
          { label: ru ? "Выданный доступ" : "Granted users", value: data?.grantedUsers },
          { label: ru ? "Помесячно" : "Monthly subscribers", value: data?.monthly },
          { label: ru ? "На год" : "Yearly subscribers", value: data?.yearly },
          { label: ru ? "Отменили" : "Canceled", value: data?.canceled },
          { label: ru ? "Неудачные платежи" : "Failed payments", value: data?.failedPayments },
          { label: "MRR", value: money(data?.mrr) },
          { label: ru ? "Получено" : "Collected revenue", value: money(data?.collectedRevenue) },
        ]}
      />
      {overview.isError ? (
        <p role="alert" className="mt-3 text-sm text-rose-300">
          {ru ? "Не удалось загрузить оплаты." : "Could not load billing figures."}{" "}
          <button type="button" className="min-h-11 underline" onClick={() => void overview.refetch()}>
            {ru ? "Повторить" : "Retry"}
          </button>
        </p>
      ) : null}
    </>
  );
}
