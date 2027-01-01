"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import type { TelegramLeadRotationChannel, TelegramLeadRotationClient } from "@telegram-system/shared";
import { StepAvatar } from "@/components/ui/v2/step-parts";
import { useI18n } from "@/providers/i18n-provider";

/** Clients with a channel and a price come first in their order; the unconfigured ones go to the end, in theirs. */
export function configuredFirst<T extends TelegramLeadRotationClient>(clients: readonly T[]) {
  const configured = (client: T) => client.leadConfiguration.hasChannel && client.leadConfiguration.hasPrice;
  return [...clients.filter(configured), ...clients.filter(client => !configured(client))];
}

export function LeadRotationList({ clients: unsorted, selectedId, selectedChannelId, choose, timezone }: {
  clients: TelegramLeadRotationClient[];
  selectedId: string | null;
  selectedChannelId?: string;
  timezone?: string;
  choose: (client: TelegramLeadRotationClient, channel?: TelegramLeadRotationChannel) => void;
}) {
  const i18n = useI18n(), { t, locale } = i18n;
  const [now] = useState(Date.now);
  const clients = configuredFirst(unsorted);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const formatDate = (date: string) => new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric", timeZone: timezone }).format(new Date(date));
  const status = (channel: TelegramLeadRotationChannel) => {
    if (channel.plannedAt) return t("newSale.rotation.planned", { date: formatDate(channel.plannedAt) });
    if (!channel.lastUsedAt) return t("newSale.rotation.never");
    const count = Math.max(0, Math.floor((now - Date.parse(channel.lastUsedAt)) / 86_400_000));
    const plural = new Intl.PluralRules(locale).select(count);
    const days = t(`newSale.rotation.day.${plural === "one" || plural === "few" ? plural : "other"}`, { count });
    return t("newSale.rotation.used", { days, date: formatDate(channel.lastUsedAt) });
  };
  const recommended = clients[0]?.channels[0] && !clients[0].channels[0].plannedAt;
  return <section className="mt-3 min-w-0">
    <h3 className="mb-1 text-[18px] font-semibold">{t("newSale.rotation.title")}</h3>
    {recommended && <p className="mb-3 text-[13px] font-semibold text-emerald-700">{t("newSale.rotation.recommended")}</p>}
    <div className="space-y-3">{clients.map(client => {
      const open = expanded.has(client.id), channels = open ? client.channels : client.channels.slice(0, 3);
      const missing = [!client.leadConfiguration.hasChannel && t("newSale.rotation.noChannel"), !client.leadConfiguration.hasPrice && t("newSale.rotation.noPrice")].filter(Boolean).join(" · ");
      return <article key={client.id} className="min-w-0 rounded-xl border border-neutral-200 p-3">
        <button type="button" className="flex min-h-11 w-full min-w-0 items-center gap-2 text-left font-semibold aria-pressed:text-emerald-700" onClick={() => choose(client)} aria-pressed={selectedId === client.id}>
          <StepAvatar name={client.displayName} url={client.photoUrl} /><span className="min-w-0 break-words">{client.displayName}</span>
        </button>
        {missing && <p className="pb-2 pl-11 text-[13px] text-neutral-500">{t("newSale.rotation.unconfigured")} · {missing}</p>}
        {channels.map(channel => <button key={channel.id} type="button" onClick={() => choose(client, channel)} aria-pressed={selectedId === client.id && selectedChannelId === channel.id}
          className="flex min-h-14 w-full min-w-0 items-center gap-2 border-t border-neutral-100 py-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700 aria-pressed:text-emerald-800">
          <StepAvatar channel name={channel.title} url={channel.photoUrl} />
          <span className="min-w-0 flex-1"><span className="block break-words text-[15px] font-medium">{channel.title}</span>
            <span className={`block text-[13px] ${!channel.plannedAt && !channel.lastUsedAt ? "font-semibold text-emerald-700" : "text-neutral-500"}`}>{status(channel)}</span></span>
          {selectedId === client.id && selectedChannelId === channel.id ? <Check size={16} aria-hidden className="shrink-0 text-emerald-700" /> : <span aria-hidden="true">›</span>}
        </button>)}
        {client.channels.length > 3 && <button type="button" className="min-h-11 pl-11 text-sm font-medium text-emerald-700" onClick={() => setExpanded(current => {
          const next = new Set(current); if (next.has(client.id)) next.delete(client.id); else next.add(client.id); return next;
        })}>{open ? t("newSale.rotation.less") : t("newSale.rotation.more", { count: client.channels.length - 3 })}</button>}
      </article>;
    })}</div>
  </section>;
}
