"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { MemberSelect } from "@/components/features/workspace/member-select";
import { Select } from "@/components/ui/v2/primitives";
import { StepAvatar, StepField, StepGroup, StepHint, StepRow } from "@/components/ui/v2/step-parts";
import { telegramAdSalesApi } from "@/lib/api";
import { telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import { useI18n } from "@/providers/i18n-provider";
import { canonicalTelegramUsername, dedupeAdvertisersByTelegramIdentity } from "../../crm/crm-client-field";
import { adSaleOriginOptions } from "../ad-sale-origin";
import type { DealOverviewProps } from "../ad-sales-deal-overview";
import { counted } from "./new-sale/shared";
import { recentBuyers } from "./new-sale/who-step";

/** «Кто купил?» of a deal that already exists: the same question and fields as in the sale window. */
export function DealClientStep(props: DealOverviewProps) {
  const i18n = useI18n(), { t } = i18n;
  const { buyerContact, selectedAdvertiserId, onSearchAdvertisers } = props;
  const known = props.selectedClient?.id === selectedAdvertiserId ? props.selectedClient : null;
  const typed = buyerContact.trim().replace(/^@+/, "");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(typed), 250);
    return () => window.clearTimeout(timer);
  }, [typed]);
  // The name the deal already holds is not a question: only a typed one is looked up and may become a client.
  // Typed again, the same name is a question too, though there is nothing in it to save.
  const [touched, setTouched] = useState(false);
  const searching = (touched || Boolean(props.clientChanged)) && !selectedAdvertiserId && typed.length >= 2;
  const found = useQuery({ queryKey: telegramAdSalesKeys.clientSearch(query), queryFn: () => onSearchAdvertisers!(query),
    enabled: Boolean(onSearchAdvertisers) && searching && query.length >= 2, staleTime: 30_000 });
  const recent = useQuery({ queryKey: telegramAdSalesKeys.recentBuyers(),
    queryFn: () => telegramAdSalesApi.listAdvertisers({ page: 1, pageSize: 50 }), staleTime: 60_000 });
  const clients = searching ? dedupeAdvertisersByTelegramIdentity(found.data ?? []).slice(0, 6) : recentBuyers(recent.data?.items ?? []);
  const pick = props.onSelectAdvertiser;
  // A typed username of an existing client is that client, with or without "@".
  const username = canonicalTelegramUsername(buyerContact);
  const same = searching && query === typed && username
    ? found.data?.find((client) => canonicalTelegramUsername(client.telegramUsername ?? "") === username) : undefined;
  useEffect(() => {
    if (same) pick(same);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per matched client
  }, [same?.id]);
  return <>
    <StepGroup>{props.kindSwitch}</StepGroup>
    <StepField label={t("newSale.client")} hint={searching && query === typed && found.isSuccess && !found.data.length
      ? username ? t("newSale.newClientUsername", { username }) : t("newSale.newClientName", { name: typed }) : undefined}>
      <input value={known?.displayName ?? buyerContact} placeholder={t("newSale.clientPlaceholder")} autoComplete="off"
        onChange={(event) => { setTouched(true); props.onSelectAdvertiser(null); props.onBuyerContact(event.target.value); }} />
    </StepField>
    {props.leadFields && <StepGroup>{props.leadFields}</StepGroup>}
    <div className={`mb-2 grid gap-x-2 ${props.leadFields ? "" : "sm:grid-cols-2"}`}>
      {!props.leadFields && <StepField label={t("newSale.originLabel")} plain>
        <Select aria-label={t("newSale.originLabel")} value={props.origin} onChange={(event) => props.onOrigin(event.target.value as DealOverviewProps["origin"])}>
          {adSaleOriginOptions.map((option) => <option key={option.value} value={option.value} data-icon-emoji={option.iconEmoji} data-icon-url={option.iconUrl}>
            {t(`newSale.origin.${option.value}`)}</option>)}
        </Select>
      </StepField>}
      <StepField label={t("newSale.seller")} plain>
        <MemberSelect control={Select} aria-label={t("newSale.seller")} value={props.sellerMemberId} onChange={props.onSellerMember} unassignedLabel={t("newSale.noSeller")} />
      </StepField>
    </div>
    {clients.length > 0 && <StepGroup title={t(searching ? "newSale.similar" : "newSale.recent")}>
      {clients.map((client) => <StepRow key={client.id} avatar={<StepAvatar name={client.displayName} url={client.photoUrl} />}
        mark="radio" checked={client.id === selectedAdvertiserId} title={client.displayName}
        caption={[client.telegramUsername, client.totalSalesCount > 0 && counted(i18n, "deals", client.totalSalesCount)].filter(Boolean).join(" · ")}
        onClick={() => pick(client)} />)}
    </StepGroup>}
    {searching && found.isError && <StepHint>{t("newSale.searchError")}</StepHint>}
  </>;
}
