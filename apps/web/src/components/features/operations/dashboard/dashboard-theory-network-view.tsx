"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { DashboardPostcardEvidence } from "@telegram-system/shared";
import { ChevronDown, Network } from "lucide-react";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { TelegramEntityAvatar } from "@/components/features/telegram/telegram/telegram-entity-avatar";
import { telegramChannelNetworksApi } from "@/lib/api";
import { networkKeys } from "@/lib/query-keys";
import {
  groupTheoryNetworks,
  summarizeTheoryChannels,
  type TheoryNetworkSummary,
} from "./dashboard-theory-network";

type Props = {
  period: DashboardPostcardEvidence;
  photos: Record<string, string | null>;
  ru: boolean;
};

/** Test 1: the picture by the postcard grid; click opens its channels. */
export function NetworkPicture({ period, photos, ru }: Props) {
  const networks = useQuery({
    queryKey: networkKeys.options(),
    queryFn: () => telegramChannelNetworksApi.listOptions(),
    staleTime: 300_000,
  });
  const [openId, setOpenId] = useState<string | null>(null);
  const groups = groupTheoryNetworks(period.channels, networks.data ?? []);
  if (!groups.length) return null;
  return (
    <div className="space-y-3" data-testid="theory-network-picture">
      {groups.map((group) => {
        const key = group.id ?? "postcards";
        const open = openId === key;
        const name = group.name ?? (ru ? "Листовки" : "Postcards");
        const icon = networks.data?.find((n) => n.id === group.id)
          ?.iconPresentation;
        return (
          <div key={key} className="space-y-2">
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpenId(open ? null : key)}
              className="w-full rounded-xl border border-neutral-800 bg-neutral-900/55 p-3 text-left hover:border-neutral-700"
            >
              <Header
                name={name}
                open={open}
                avatar={
                  icon ? (
                    <IconAvatar icon={icon} label={name} size="sm" />
                  ) : (
                    <Network size={18} className="text-violet-300" />
                  )
                }
                caption={
                  ru
                    ? `Сетка · каналов: ${group.channels.length}`
                    : `Network · channels: ${group.channels.length}`
                }
              />
              <Metrics
                summary={summarizeTheoryChannels(group.channels)}
                ru={ru}
              />
            </button>
            {open && (
              <div className="space-y-2 pl-2 sm:pl-6" data-testid="theory-network-channels">
                {group.channels.map((channel) => (
                  <div
                    key={channel.id}
                    className="rounded-xl border border-neutral-800 bg-neutral-900/30 p-3"
                  >
                    <Header
                      name={channel.title}
                      avatar={
                        <TelegramEntityAvatar
                          kind="channel"
                          imageUrl={photos[channel.id]}
                          alt={channel.title}
                          size="sm"
                        />
                      }
                    />
                    <Metrics
                      summary={summarizeTheoryChannels([channel])}
                      ru={ru}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Header({
  name,
  avatar,
  caption,
  open,
}: {
  name: string;
  avatar: React.ReactNode;
  caption?: string;
  open?: boolean;
}) {
  return (
    <div className="mb-3 flex items-center gap-2">
      {avatar}
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium text-neutral-100">{name}</div>
        {caption && <div className="text-xs text-neutral-500">{caption}</div>}
      </div>
      {open !== undefined && (
        <ChevronDown
          size={18}
          className={`text-neutral-400 transition-transform ${open ? "rotate-180" : ""}`}
        />
      )}
    </div>
  );
}

function Metrics({ summary, ru }: { summary: TheoryNetworkSummary; ru: boolean }) {
  const locale = ru ? "ru-RU" : "en-US";
  const num = (n: number | null, signed = false) =>
    n == null
      ? "—"
      : new Intl.NumberFormat(locale, {
          signDisplay: signed ? "exceptZero" : "auto",
        }).format(n);
  const tone =
    summary.verdict === "plus"
      ? "text-emerald-300"
      : summary.verdict === "minus"
        ? "text-rose-300"
        : "text-neutral-500";
  const verdictText = {
    plus: ru ? "В плюсе после ВП" : "In the green after VP",
    minus: ru ? "В минусе после ВП" : "In the red after VP",
    unknown: ru ? "Нет данных для итога" : "Not enough data",
  }[summary.verdict];
  const cells = [
    [ru ? "Отписалось за полные дни" : "Unsubscribed on complete days", num(summary.departures)],
    [ru ? "Заявок на ВП" : "VP requests", num(summary.requests)],
    [ru ? "На начало периода" : "At period start", num(summary.start)],
    [
      ru ? "Отписалось (без впуска после ВП)" : "Left (excl. VP joiners)",
      num(summary.left),
    ],
    [
      ru
        ? "Естественное изменение (без впущенных ВП)"
        : "Natural change (excl. VP joiners)",
      num(summary.naturalChange, true),
    ],
  ];
  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
        {cells.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-neutral-400">{label}</dt>
            <dd className="text-lg font-semibold tabular-nums text-neutral-100">
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <div className={`flex flex-wrap items-baseline gap-2 ${tone}`}>
        <span className="text-xl font-semibold tabular-nums">
          {num(summary.change, true)}
        </span>
        <span className="text-sm font-medium">{verdictText}</span>
      </div>
    </div>
  );
}
