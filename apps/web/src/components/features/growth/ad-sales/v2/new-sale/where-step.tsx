"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { Chip, StepAvatar, StepField, StepHint, StepRow } from "@/components/ui/v2/step-parts";
import { telegramAdSalesApi, type TelegramChannel, type TelegramChannelNetwork } from "@/lib/api";
import { moneyLabel } from "@/lib/features/finance/currency-label";
import { adProductLabel } from "@/lib/features/growth/ad-product-label";
import { telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import { useI18n } from "@/providers/i18n-provider";
import { productPrice } from "../../ad-sale-placement-draft";
import { counted, type NewSale } from "./shared";
import { channelName } from "@/lib/channel-name";

const SEARCH_FROM = 12;

export function WhereStep({ sale, channels, networks }: { sale: NewSale; channels: TelegramChannel[]; networks: TelegramChannelNetwork[] }) {
  const i18n = useI18n(), { t, locale } = i18n;
  const [search, setSearch] = useState("");
  const selected = new Set(sale.effectiveChannelIds);
  const all = channels.map(channel => channel.id);
  const products = useQuery({
    queryKey: telegramAdSalesKeys.productsByChannels(all),
    queryFn: () => telegramAdSalesApi.listProductsByChannels(all),
    enabled: all.length > 0,
    staleTime: 60_000,
  });
  const choose = (ids: Set<string>) => {
    sale.setChannelSelectionMode("channels");
    sale.setSelectedNetworkId("");
    sale.setSelectedChannelIds(all.filter(id => ids.has(id)));
  };
  const toggle = (ids: string[]) => {
    const next = new Set(selected), remove = ids.every(id => next.has(id));
    for (const id of ids) if (remove) next.delete(id); else next.add(id);
    choose(next);
  };
  const people = (count: number) => t("newSale.subscribers", { count: count.toLocaleString(locale) });
  const groups = networks.filter(network => network.systemKey !== "ALL")
    .map(network => ({ id: network.id, name: network.name, icon: network.iconPresentation, ids: network.channels.map(channel => channel.id).filter(id => all.includes(id)) }))
    .filter(group => group.ids.length > 0);
  // Found by the full stored title and by the name as it is shown.
  const query = search.trim().toLowerCase();
  const visible = channels.filter(channel => [channel.title, channelName(channel.title)].some(name => name.toLowerCase().includes(query)));
  const chosen = channels.filter(channel => selected.has(channel.id));
  return <>
    <div role="group" aria-label={t("newSale.networks")} className="nx-chips mb-2">
      <Chip on={all.length > 0 && chosen.length === all.length} partial={chosen.length > 0} onClick={() => toggle(all)}>
        {t("newSale.all")} <small className="text-neutral-500">{all.length}</small></Chip>
      {groups.map(group => {
        const count = group.ids.filter(id => selected.has(id)).length;
        return <Chip key={group.id} on={count === group.ids.length} partial={count > 0} onClick={() => toggle(group.ids)}>
          {group.icon && <IconAvatar icon={group.icon} label={group.name} size="xs" bordered={false} decorative className="!rounded-full !bg-transparent" />}{group.name} <small className="text-neutral-500">{count && count < group.ids.length ? t("newSale.ofTotal", { count, total: group.ids.length }) : group.ids.length}</small>
        </Chip>;
      })}
    </div>
    {channels.length >= SEARCH_FROM && <StepField label={t("newSale.findChannel")}>
      <input type="search" value={search} onChange={event => setSearch(event.target.value)} /></StepField>}
    {visible.map(channel => {
      const product = (sale.productsByChannelId[channel.id] ?? products.data?.[channel.id])?.[0];
      return <StepRow key={channel.id} mark="checkbox" checked={selected.has(channel.id)} title={channelName(channel.title)}
        avatar={<StepAvatar name={channel.title} url={channel.photoUrl} channel />} onClick={() => toggle([channel.id])}
        caption={[channel.currentSubscribersCount != null && people(channel.currentSubscribersCount),
          product && `${adProductLabel(product.name, locale === "ru")} ${Number(productPrice(product)) > 0 ? moneyLabel(productPrice(product), product.currency, locale) : t("newSale.noPrice")}`].filter(Boolean).join(" · ")} />;
    })}
    {!channels.length && <StepHint>{t("newSale.noChannels")}</StepHint>}
    {chosen.length > 0 && <div className="flex min-h-13 items-center justify-between gap-3 text-[13px] text-neutral-500">
      <span>{t("newSale.selected", { channels: counted(i18n, "channels", chosen.length), people: people(chosen.reduce((sum, channel) => sum + (channel.currentSubscribersCount ?? 0), 0)) })}</span>
      <button type="button" className="min-h-11 font-[560] text-blue-300" onClick={() => choose(new Set())}>{t("newSale.reset")}</button>
    </div>}
  </>;
}
