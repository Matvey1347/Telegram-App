"use client";

import { Link2, Unlink } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import type { TelegramAdvertiserLink } from "@telegram-system/shared";
import { Select } from "@/components/ui/v2/primitives";
import { StepField, StepFold, StepGroup, StepHint, StepIcon, StepRow } from "@/components/ui/v2/step-parts";
import { telegramAdSalesApi, type TelegramChannel } from "@/lib/api";
import { channelName } from "@/lib/channel-name";
import { channelLocalDateKey } from "@/lib/features/growth/telegram-ad-sales";
import { useI18n } from "@/providers/i18n-provider";
import type { AdSaleClientLink } from "../../ad-sale-client-link";
import { dayLabel, type NewSale } from "./shared";

/** The client's link a leads deal advertises; the longest unused come first, and choosing is optional. */
export function ClientLinkChoice({ sale, channels, timezone, onEdit }:
  { sale: NewSale; channels: TelegramChannel[]; timezone: string; onEdit: () => void }) {
  const i18n = useI18n(), { t, locale } = i18n;
  const advertiserId = sale.selectedAdvertiserId;
  const links = useQuery({
    queryKey: ["telegram-advertiser-links", advertiserId, false],
    queryFn: () => telegramAdSalesApi.listAdvertiserLinks(advertiserId!, false),
    enabled: Boolean(advertiserId),
  });
  if (!advertiserId) return null;
  if (links.isError) return <StepHint>{t("newSale.link.failed")}</StepHint>;
  if (!links.data?.length) return links.data ? <StepHint>{t("newSale.link.empty")}</StepHint> : null;

  const choice = sale.clientLink?.advertiserId === advertiserId ? sale.clientLink : null;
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
  const placements = sale.placements, today = channelLocalDateKey(new Date(), timezone);

  return <StepGroup title={t("newSale.link.title")}>
    <div role="radiogroup" aria-label={t("newSale.link.title")}>
      <StepRow mark="radio" checked={!choice?.linkId} avatar={<StepIcon Icon={Unlink} />} title={t("newSale.link.none")}
        onClick={() => change({ linkId: "", label: "" })} />
      {links.data.map(link => <StepRow key={link.id} mark="radio" checked={choice?.linkId === link.id} avatar={<StepIcon Icon={Link2} tone="green" />}
        title={channelName(link.channelName)} caption={<><span className="block break-all">{link.url}</span><span className="block">{used(link)}</span></>}
        onClick={() => change({ linkId: link.id, label: link.channelName })} />)}
    </div>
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
            {links.data.map(link => <option key={link.id} value={link.id}>{channelName(link.channelName)}</option>)}
          </Select>
        </StepField>;
      })}
    </StepFold>}
  </StepGroup>;
}
