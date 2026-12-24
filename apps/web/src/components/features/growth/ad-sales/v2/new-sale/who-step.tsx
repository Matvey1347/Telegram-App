"use client";

import { Wallet } from "lucide-react";
import { useEffect, useState, type RefObject } from "react";
import { useQuery } from "@tanstack/react-query";
import type { TelegramAdSaleOrigin, TelegramAdvertiser } from "@telegram-system/shared";
import { MemberSelect } from "@/components/features/workspace/member-select";
import { SegmentedControl, Select } from "@/components/ui/v2/primitives";
import { StepAvatar, StepField, StepFold, StepGroup, StepHint, StepIcon, StepRow } from "@/components/ui/v2/step-parts";
import { telegramAdSalesApi } from "@/lib/api";
import { useI18n } from "@/providers/i18n-provider";
import { advertiserContact, canonicalTelegramUsername, dedupeAdvertisersByTelegramIdentity } from "../../../crm/crm-client-field";
import { adSaleOriginOptions } from "../../ad-sale-origin";
import { counted, type NewSale } from "./shared";

/** Clients who bought most recently come first; the rest of the base fills the list. */
export function recentBuyers(clients: TelegramAdvertiser[]) {
  return dedupeAdvertisersByTelegramIdentity(clients)
    .sort((a, b) => (b.lastPurchaseAt ?? "").localeCompare(a.lastPurchaseAt ?? "")).slice(0, 6);
}

export function WhoStep({ sale, next, onSearch, originTouchedRef, onMutual, onPayLeads, member, onEdit }: {
  sale: NewSale;
  next: () => void;
  onSearch: (query: string) => Promise<TelegramAdvertiser[]>;
  originTouchedRef: RefObject<boolean>;
  /** Opens the mutual promotion window; absent when the user may not create one. */
  onMutual?: () => void;
  /** Opens «Оплатили заявки» instead of a new deal. */
  onPayLeads: () => void;
  /** Name of the chosen seller. */
  member?: string;
  /** The user changed what the window had filled in itself. */
  onEdit: () => void;
}) {
  const i18n = useI18n(), { t } = i18n;
  const { leads, externalSale, advertiserContact: contact, selectedAdvertiserId, selectedAdvertiser } = sale;
  const typed = contact.trim().replace(/^@+/, "");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(typed), 250);
    return () => window.clearTimeout(timer);
  }, [typed]);
  const searching = !selectedAdvertiserId && typed.length >= 2;
  const found = useQuery({
    queryKey: ["telegram-ad-sales", "new-sale-clients", query],
    queryFn: () => onSearch(query),
    enabled: searching && query.length >= 2,
    staleTime: 30_000,
  });
  const recent = useQuery({
    queryKey: ["telegram-ad-sales", "recent-buyers"],
    queryFn: () => telegramAdSalesApi.listAdvertisers({ page: 1, pageSize: 50 }),
    staleTime: 60_000,
  });
  const settled = searching && query === typed && found.isSuccess;
  const clients = searching
    ? dedupeAdvertisersByTelegramIdentity(found.data ?? []).slice(0, 6)
    : recentBuyers(recent.data?.items ?? []);

  const pick = (client: TelegramAdvertiser) => {
    sale.setSelectedAdvertiser(client);
    sale.setSelectedAdvertiserId(client.id);
    sale.setAdvertiserMatches([]);
    sale.setAdvertiserContact(advertiserContact(client));
    sale.setAdvertiserTelegram(canonicalTelegramUsername(client.telegramUsername ?? ""));
    if (!originTouchedRef.current) sale.setSaleOrigin(client.totalSalesCount > 0 ? "REPEAT" : "DIRECT");
  };
  // A typed @username of an existing client is that client, never a duplicate.
  const same = settled && canonicalTelegramUsername(contact)
    ? found.data?.find(client => canonicalTelegramUsername(client.telegramUsername ?? "") === canonicalTelegramUsername(contact)) : undefined;
  useEffect(() => {
    if (same) pick(same);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per matched client
  }, [same?.id]);

  const known = selectedAdvertiser?.id === selectedAdvertiserId ? selectedAdvertiser : null;
  const hint = known ? known.totalSalesCount > 0 ? t("newSale.boughtBefore", { deals: counted(i18n, "deals", known.totalSalesCount) }) : t("newSale.noDealsYet")
    // A single Latin word is saved as a username, so it is shown as one.
    : settled && !clients.length ? canonicalTelegramUsername(contact) && !contact.trim().startsWith("@")
      ? t("newSale.newClientUsername", { username: canonicalTelegramUsername(contact) }) : t("newSale.newClient") : undefined;
  const origin = t(`newSale.origin.${sale.saleOrigin}`);
  return <>
    <div className="mb-3">
      <SegmentedControl ariaLabel={t("newSale.dealType")} value={leads ? "leads" : "sale"} tabs
        options={[{ value: "sale", label: t("newSale.regular") }, { value: "leads", label: t("adSale.leads") },
          ...(onMutual ? [{ value: "mutual", label: t("newSale.mutual") }] : [])]}
        onChange={(value: string) => {
          if (value === "mutual") return onMutual?.();
          onEdit();
          sale.setLeads(value === "leads");
          if (value === "leads") sale.setExternalSale(false);
        }} />
    </div>
    {leads && <div className="mb-3"><StepRow avatar={<StepIcon Icon={Wallet} tone="green" />} title={t("adSale.payLeads")} caption={t("newSale.pay.open")} onClick={onPayLeads} /></div>}
    <StepField label={t("newSale.client")} hint={hint}>
      <input value={known?.displayName ?? contact} placeholder={t(externalSale ? "newSale.clientAnyPlaceholder" : "newSale.clientPlaceholder")}
        autoComplete="off" onChange={event => {
          sale.setAdvertiserContact(event.target.value);
          sale.setAdvertiserTelegram(canonicalTelegramUsername(event.target.value));
          sale.setSelectedAdvertiser(null);
          sale.setSelectedAdvertiserId(null);
        }} />
    </StepField>
    {!searching && recent.isPending && <StepHint>{t("common.loading")}</StepHint>}
    {clients.length > 0 && <StepGroup title={t(searching ? "newSale.similar" : "newSale.recent")}>
      {clients.map(client => <StepRow key={client.id} avatar={<StepAvatar name={client.displayName} url={client.photoUrl} />}
        title={client.displayName} caption={[client.telegramUsername, client.totalSalesCount > 0 && counted(i18n, "deals", client.totalSalesCount)].filter(Boolean).join(" · ")}
        onClick={() => { pick(client); next(); }} />)}
    </StepGroup>}
    {searching && found.isError && <StepHint>{t("newSale.searchError")}</StepHint>}
    <StepFold title={`${t("newSale.more")}: ${[t(externalSale ? "newSale.externalChannels" : "newSale.ownChannels"), !leads && origin,
      member && `${t("newSale.seller")} ${member}`].filter(Boolean).map(part => part && part[0].toLowerCase() + part.slice(1)).join(", ")}`}>
      {!leads && <div className="mb-3">
        <SegmentedControl ariaLabel={t("newSale.whatSold")} value={externalSale ? "external" : "own"}
          options={[{ value: "own", label: t("newSale.ownChannels") }, { value: "external", label: t("newSale.externalChannels") }]}
          onChange={value => { onEdit(); sale.setExternalSale(value === "external"); }} />
      </div>}
      {!leads && <StepField label={t("newSale.originLabel")} plain>
        <Select aria-label={t("newSale.originLabel")} value={sale.saleOrigin} onChange={event => {
          originTouchedRef.current = true;
          onEdit();
          sale.setSaleOrigin(event.target.value as TelegramAdSaleOrigin);
        }}>
          {adSaleOriginOptions.map(option => <option key={option.value} value={option.value} data-icon-emoji={option.iconEmoji} data-icon-url={option.iconUrl}>
            {t(`newSale.origin.${option.value}`)}</option>)}
        </Select>
      </StepField>}
      <p className="mb-1 text-[13px] text-neutral-500">{t("newSale.seller")}</p>
      <div className="[&_button]:min-h-11"><MemberSelect value={sale.assignedMemberId} onChange={id => {
        // The first value is the current member, filled in by the field itself.
        if (sale.assignedMemberId) onEdit();
        sale.setAssignedMemberId(id);
      }} defaultToCurrent unassignedLabel={t("newSale.noSeller")} /></div>
    </StepFold>
  </>;
}
