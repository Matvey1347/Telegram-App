"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { TelegramBotChannelAccessSummary, TelegramBotRuntimeEnvironment } from "@telegram-system/shared";
import { botBillingApi } from "@/lib/features/finance/bot-billing-api";
import { botBillingKeys } from "@/lib/query-keys";
import { useBotText } from "./use-bot-text";

export type Figure = { label: string; value?: number | string; alert?: boolean };

/** The main numbers of a bot, visible without opening it. */
export function Figures({ label, items, wide }: { label: string; items: Figure[]; wide?: boolean }) {
  return (
    <dl aria-label={label} className={`grid grid-cols-2 gap-2 ${wide ? "lg:grid-cols-4" : ""}`}>
      {items.map((item) => (
        <div key={item.label} className="min-w-0 rounded-xl border border-neutral-800 px-3 py-2">
          <dt className="text-[13px] text-neutral-500">{item.label}</dt>
          <dd className={`text-[22px] font-[710] tabular-nums wrap-anywhere ${item.alert ? "text-amber-300" : ""}`}>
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
export function FinanceFigures({ botId, environment, metrics, shared }: {
  botId: string;
  environment: TelegramBotRuntimeEnvironment;
  metrics?: Metrics;
  /** The list counts all versions of a bot together; with two of them its numbers are not those of this version. */
  shared?: boolean;
}) {
  const say = useBotText();
  const { target, seen } = useSeen();
  const overview = useQuery({
    queryKey: botBillingKeys.overview(botId, environment),
    queryFn: () => botBillingApi.overview(botId, environment),
    enabled: seen,
  });
  const data = overview.data?.analytics;
  // The list numbers may be older: they only fill the wait or a failed read.
  const listed = shared ? undefined : metrics;
  const registered = data?.registeredUsers ?? listed?.registeredUsers;
  const paid = data?.paidUsers ?? listed?.paidUsers;
  const conversion = registered === undefined || paid === undefined
    ? undefined
    : `${(registered ? (paid / registered) * 100 : 0).toFixed(1)}%`;
  return (
    <div ref={target}>
      <Figures
        label={say("botsV2.metrics")}
        items={[
          { label: say("botsV2.registered"), value: registered },
          { label: say(shared ? "botsV2.activeBoth" : "botsV2.active"), value: metrics?.activeUsers },
          { label: say("botsV2.paid"), value: paid },
          { label: say("botsV2.conversion"), value: conversion },
        ]}
      />
      {overview.isError ? (
        <p role="alert" className="relative z-10 mt-2 text-sm text-rose-300">
          {say("botsV2.figuresFailed")}{" "}
          <button type="button" className="min-h-11 underline" onClick={() => void overview.refetch()}>{say("botsV2.retry")}</button>
        </p>
      ) : null}
    </div>
  );
}

/** Becomes true once the element is on the screen, so a long list does not read the billing of every bot at once. */
function useSeen() {
  const target = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (seen || !target.current) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
    });
    observer.observe(target.current);
    return () => observer.disconnect();
  }, [seen]);
  return { target, seen };
}
