"use client";

import { Link2, Link2Off, Unlink } from "lucide-react";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { TelegramAdvertiserLink } from "@telegram-system/shared";
import { Button, Select } from "@/components/ui/v2/primitives";
import { StepField, StepFold, StepGroup, StepIcon, StepRow } from "@/components/ui/v2/step-parts";
import { telegramAdSalesApi, type TelegramChannel } from "@/lib/api";
import { channelName } from "@/lib/channel-name";
import { channelLocalDateKey } from "@/lib/features/growth/telegram-ad-sales";
import { useI18n } from "@/providers/i18n-provider";
import { type AdSaleClientLink } from "../../ad-sale-client-link";
import { AddLinkForm } from "../../crm/crm-client-link-row";
import { clientChannelsKey } from "../../crm/crm-client-link-text";
import { dayLabel, type NewSale } from "./shared";

/** The client's link a leads deal advertises; the longest unused come first, and choosing is optional. */
export function ClientLinkChoice({ sale, channels, timezone, onEdit }:
  { sale: NewSale; channels: TelegramChannel[]; timezone: string; onEdit: () => void }) {
  const i18n = useI18n(), { t, locale } = i18n;
  const [adding, setAdding] = useState(false), [channelId, setChannelId] = useState("");
  const advertiserId = sale.selectedAdvertiserId;
  const links = useQuery({
    queryKey: ["telegram-advertiser-links", advertiserId, false],
    queryFn: () => telegramAdSalesApi.listAdvertiserLinks(advertiserId!, false),
    enabled: Boolean(advertiserId),
  });
  const clientChannels = useQuery({
    queryKey: [...clientChannelsKey(advertiserId ?? ""), false],
    queryFn: () => telegramAdSalesApi.listAdvertiserChannels(advertiserId!, false),
    enabled: Boolean(advertiserId && adding),
  });
  if (!advertiserId) return null;
  const choice = sale.clientLink?.advertiserId === advertiserId ? sale.clientLink : null;
  const list = links.data ?? [], notice = links.isError ? t("newSale.link.failed") : links.data && !list.length ? t("newSale.link.empty") : undefined;
  const missing = (id?: string) => Boolean(id) && !list.some(link => link.id === id);
  const state = links.isPending ? t("common.loading") : <span className="text-rose-300">{t(links.isError ? "newSale.link.unchecked" : "newSale.link.gone")}</span>;
  const change = (next: Partial<AdSaleClientLink>) => {
    onEdit();
    sale.setClientLink({ advertiserId, linkId: "", label: "", own: {}, ...choice, ...next });
  };
  // "12 Dec", without the weekday: these dates are about how long ago, not about planning.
  const day = (value: string) => new Intl.DateTimeFormat(locale === "ru" ? "ru-RU" : "en-GB", { day: "numeric", month: "short", timeZone: timezone })
    .format(new Date(value)).replace(/\.$/, "");
  const used = (link: TelegramAdvertiserLink) => [
    link.lastUsedAt ? t("newSale.link.lastUsed", { date: day(link.lastUsedAt) }) : t("newSale.link.never"),
    link.plannedAt ? t("newSale.link.planned", { date: day(link.plannedAt) }) : "",
  ].filter(Boolean).join(" · ");
  const ownMissing = sale.placements.length > 1 && !links.isPending && sale.placements.some(item => missing(choice?.own[item.key]));
  const placements = sale.placements, today = channelLocalDateKey(new Date(), timezone);

  return <StepGroup title={t("newSale.link.title")} hint={notice}>
    <div role="radiogroup" aria-label={t("newSale.link.title")}>
      <StepRow mark="radio" checked={!choice?.linkId} avatar={<StepIcon Icon={Unlink} />} title={t("newSale.link.none")}
        onClick={() => change({ linkId: "", label: "" })} />
      {missing(choice?.linkId) && <StepRow mark="radio" checked avatar={<StepIcon Icon={Link2Off} />} title={channelName(choice!.label) || t("newSale.link.goneName")} caption={state} />}
      {list.map(link => <StepRow key={link.id} mark="radio" checked={choice?.linkId === link.id} avatar={<StepIcon Icon={Link2} tone="green" />}
        title={channelName(link.channelName)} caption={<><span className="block break-all">{link.url}</span><span className="block">{used(link)}</span></>}
        onClick={() => change({ linkId: link.id, label: link.channelName })} />)}
    </div>
    <div className="pt-3">{adding ? <>
      {Boolean(clientChannels.data?.length) && <StepField label={t("crmClients.links.channel")} plain>
        <Select aria-label={t("crmClients.links.channel")} value={channelId} onChange={event => setChannelId(event.target.value)}>
          <option value="">{t("newSale.link.otherChannel")}</option>
          {clientChannels.data?.map(channel => <option key={channel.id} value={channel.id} data-icon-url={channel.photoUrl ?? undefined} data-icon-fallback={channel.title}>{channelName(channel.title)}</option>)}
        </Select>
      </StepField>}
      <AddLinkForm key={advertiserId} advertiserId={advertiserId} channelId={channelId || undefined}
        onCreated={link => change({ linkId: link.id, label: link.channelName })} onDone={() => { setAdding(false); setChannelId(""); }} />
    </> :
      <Button variant="secondary" onClick={() => setAdding(true)}>{t("crmClients.links.add")}</Button>}</div>
    {ownMissing && <p role="alert" className="mt-2 text-[13px] text-rose-300">{t("newSale.link.ownGone")}</p>}
    {placements.length > 1 && <StepFold title={t("newSale.link.own")}>
      {placements.map(placement => {
        const name = `${channelName(channels.find(channel => channel.id === placement.channelId)?.title)} · ${dayLabel(i18n, placement.date, today)} ${placement.time}`;
        return <StepField key={placement.key} label={name} plain>
          <Select aria-label={name} value={choice?.own[placement.key] ?? "same"} onChange={event => {
            const own = { ...choice?.own };
            if (event.target.value === "same") delete own[placement.key]; else own[placement.key] = event.target.value;
            change({ own });
          }}>
            <option value="same">{t("newSale.link.same")}</option>
            <option value="">{t("newSale.link.none")}</option>
            {missing(choice?.own[placement.key]) && <option value={choice!.own[placement.key]}>{links.isPending ? t("common.loading") : t("newSale.link.goneName")}</option>}
            {list.map(link => <option key={link.id} value={link.id}>{channelName(link.channelName)}</option>)}
          </Select>
        </StepField>;
      })}
    </StepFold>}
  </StepGroup>;
}
