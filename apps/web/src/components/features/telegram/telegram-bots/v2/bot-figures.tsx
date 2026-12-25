"use client";

import { useQuery } from "@tanstack/react-query";
import type { TelegramBotChannelAccessSummary, TelegramBotRuntimeEnvironment } from "@telegram-system/shared";
import { botBillingApi } from "@/lib/features/finance/bot-billing-api";
import { botBillingKeys } from "@/lib/query-keys";
import { useBotText } from "./use-bot-text";

export type Figure = { label: string; value?: number | string };

/** The main numbers of a bot, visible without opening it. */
export function Figures({ label, items }: { label: string; items: Figure[] }) {
  return (
    <dl aria-label={label} className="grid grid-cols-2 gap-2">
      {items.map((item) => (
        <div key={item.label} className="min-w-0 rounded-xl border border-neutral-800 px-3 py-2">
          <dt className="text-[13px] text-neutral-500">{item.label}</dt>
          <dd className="text-[22px] font-[710] tabular-nums wrap-anywhere">
            {typeof item.value === "number" ? item.value.toLocaleString() : item.value ?? "—"}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function AudienceFigures({ registered, active }: { registered?: number; active?: number }) {
  const say = useBotText();
  return (
    <Figures
      label={say("botsV2.metrics")}
      items={[
        { label: say("botsV2.registered"), value: registered },
        { label: say("botsV2.active"), value: active },
      ]}
    />
  );
}

export function AccessFigures({ summary }: { summary: TelegramBotChannelAccessSummary }) {
  const say = useBotText();
  return (
    <Figures
      label={say("botsV2.access")}
      items={[
        { label: say("botsV2.channels"), value: summary.totalChannels },
        { label: say("botsV2.canPost"), value: summary.canPost },
        { label: say("botsV2.inviteLinks"), value: summary.canManageInviteLinks },
        { label: say("botsV2.stats"), value: summary.canViewStats },
      ]}
    />
  );
}

type Metrics = { registeredUsers?: number; activeUsers?: number; paidUsers?: number };

/** The four numbers the owner looks at first; the rest are on the panel the card opens. */
export function FinanceFigures({ botId, environment, metrics }: {
  botId: string;
  environment: TelegramBotRuntimeEnvironment;
  metrics?: Metrics;
}) {
  const say = useBotText();
  // The same numbers as on the panel; the list ones may be older and only fill the wait or a failed read.
  const overview = useQuery({
    queryKey: botBillingKeys.overview(botId, environment),
    queryFn: () => botBillingApi.overview(botId, environment),
  });
  const data = overview.data?.analytics;
  const registered = data?.registeredUsers ?? metrics?.registeredUsers;
  const paid = data?.paidUsers ?? metrics?.paidUsers;
  const conversion = registered === undefined || paid === undefined
    ? undefined
    : `${(registered ? (paid / registered) * 100 : 0).toFixed(1)}%`;
  return (
    <Figures
      label={say("botsV2.metrics")}
      items={[
        { label: say("botsV2.registered"), value: registered },
        { label: say("botsV2.active"), value: metrics?.activeUsers },
        { label: say("botsV2.paid"), value: paid },
        { label: say("botsV2.conversion"), value: conversion },
      ]}
    />
  );
}
