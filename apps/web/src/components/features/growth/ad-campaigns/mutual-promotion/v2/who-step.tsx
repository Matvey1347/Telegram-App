"use client";

import { channelName } from "@/lib/channel-name";
import { ChevronRight, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CrossPromotionPlan } from "@telegram-system/shared";
import { telegramAdSalesApi, type TelegramChannel } from "@/lib/api";
import { telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import { canonicalTelegramUsername } from "../../../crm/crm-client-field";
import { lastPromotion, matchPartners, promotionPartner, type Partner } from "./partners";
import { Avatar, LabelledInput, PickRow, RowIcon, useCopy } from "./wizard-parts";
import styles from "./promotion-wizard.module.css";

/** The clients the sale window starts from too, so both share one answer. */
export const useRecentClients = (enabled = true) => useQuery({
  queryKey: ["telegram-ad-sales", "recent-buyers"],
  queryFn: () => telegramAdSalesApi.listAdvertisers({ page: 1, pageSize: 50 }),
  enabled,
  staleTime: 60_000,
});

export function WhoStep({ contact, advertiserId, plans, channels, onType, onPick, onRepeat }: {
  contact: string;
  advertiserId: string | null;
  plans: readonly CrossPromotionPlan[];
  channels: readonly TelegramChannel[];
  onType: (contact: string) => void;
  onPick: (partner: Partner) => void;
  onRepeat?: (plan: CrossPromotionPlan) => void;
}) {
  const { say } = useCopy();
  const typed = contact.trim();
  const [search, setSearch] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(typed.replace(/^@+/, "")), 250);
    return () => window.clearTimeout(timer);
  }, [typed]);
  // One letter would wake the CRM for a list nobody can use.
  const crm = useQuery({
    queryKey: telegramAdSalesKeys.crmAdvertisers({ promotionPartner: search }),
    queryFn: () => telegramAdSalesApi.searchAdvertisers({ q: search, limit: 20 }),
    enabled: search.length >= 2,
    staleTime: 60_000,
  });
  const chosen = Boolean(advertiserId);
  // Nothing typed yet: the base is offered right away, the same list the sale window starts from.
  const base = useRecentClients();
  const found = search.length >= 2 ? crm.data ?? [] : [];
  const partners = matchPartners(plans, typed && !chosen ? found : [...found, ...base.data?.items ?? []], chosen ? "" : typed);
  const last = typed ? null : lastPromotion(plans);
  const titles = last?.publisherChannelIds.flatMap((id) => channelName(channels.find((channel) => channel.id === id)?.title) || []) ?? [];
  return <>
    <LabelledInput label={say("Партнёр", "Partner")} placeholder={say("@username или имя", "@username or name")} value={contact}
      onChange={(event) => onType(event.target.value)} />
    {last && onRepeat && <div className={styles.group}>
      <PickRow left={<RowIcon tone="bg-violet-950 text-violet-300"><RefreshCw size={20} /></RowIcon>}
        title={say("Повторить прошлое ВП", "Repeat the last promotion")}
        caption={`${[promotionPartner(last)?.name, ...titles.slice(0, 2)].join(", ")}${titles.length > 2 ? ` ${say("и ещё", "and")} ${titles.length - 2}${say("", " more")}` : ""}`}
        right={<ChevronRight size={18} />} onClick={() => onRepeat(last)} />
    </div>}
    {partners.length > 0 ? <>
      <h4 className={styles.title}>{typed && !chosen ? say("Похожие", "Similar") : say("Уже в базе", "Already in the base")}</h4>
      <div role="radiogroup" className={styles.group}>
        {partners.map((partner) => {
          const on = chosen ? partner.advertiserId === advertiserId : Boolean(typed) && canonicalTelegramUsername(typed) === partner.username;
          return <PickRow key={partner.key} role="radio" aria-checked={on} left={<Avatar name={partner.name} photoUrl={partner.photoUrl} />}
            title={partner.name} caption={[partner.known && say("ВП", "VP"), partner.username !== partner.name && partner.username].filter(Boolean).join(" · ")}
            right={on ? <span className={styles.dot} /> : <ChevronRight size={18} />} onClick={() => onPick(partner)} />;
        })}
      </div>
    </> : typed && !crm.isFetching && <p className={styles.hint}>{canonicalTelegramUsername(typed)
      ? say("В базе такого нет. Запомним по @username при сохранении.", "Not in the base yet. We will remember the @username on save.")
      : say("В базе такого нет. Нового партнёра укажи через @username.", "Not in the base. Add a new partner by @username.")}</p>}
  </>;
}
