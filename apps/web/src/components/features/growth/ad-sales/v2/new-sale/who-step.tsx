"use client";

import { Wallet } from "lucide-react";
import type { RefObject } from "react";
import { useQuery } from "@tanstack/react-query";
import type { TelegramAdSaleOrigin, TelegramAdvertiser } from "@telegram-system/shared";
import { MemberSelect } from "@/components/features/workspace/member-select";
import { SegmentedControl, Select } from "@/components/ui/v2/primitives";
import { StepAvatar, StepField, StepGroup, StepHint, StepIcon, StepRow } from "@/components/ui/v2/step-parts";
import { telegramAdSalesApi } from "@/lib/api";
import { useI18n } from "@/providers/i18n-provider";
import { canonicalTelegramUsername, dedupeAdvertisersByTelegramIdentity } from "../../../crm/crm-client-field";
import { isAdSaleClientName } from "../../ad-sale-client-name";
import { adSaleOriginOptions } from "../../ad-sale-origin";
import { saleProblem } from "./sale-problems";
import { counted, type NewSale } from "./shared";
import type { useClientSearch } from "./use-client-search";

/** Clients who bought most recently come first; the rest of the base fills the list. */
export function recentBuyers(clients: TelegramAdvertiser[]) {
  return dedupeAdvertisersByTelegramIdentity(clients)
    .sort((a, b) => (b.lastPurchaseAt ?? "").localeCompare(a.lastPurchaseAt ?? "")).slice(0, 6);
}

export function WhoStep({ sale, search, originTouchedRef, onMutual, onPayLeads, onSeller, onEdit }: {
  sale: NewSale;
  search: ReturnType<typeof useClientSearch>;
  originTouchedRef: RefObject<boolean>;
  /** Opens the mutual promotion window; absent when the user may not create one. */
  onMutual?: () => void;
  /** Opens «Оплатили заявки» instead of a new deal. */
  onPayLeads: () => void;
  onSeller: (memberId: string) => void;
  /** The user changed what the window had filled in itself. */
  onEdit: () => void;
}) {
  const i18n = useI18n(), { t } = i18n;
  const { leads, externalSale, advertiserContact: contact, selectedAdvertiserId, selectedAdvertiser } = sale;
  const recent = useQuery({
    queryKey: ["telegram-ad-sales", "recent-buyers"],
    queryFn: () => telegramAdSalesApi.listAdvertisers({ page: 1, pageSize: 50 }),
    staleTime: 60_000,
  });
  const known = selectedAdvertiser?.id === selectedAdvertiserId ? selectedAdvertiser : null;
  const buyers = recentBuyers(recent.data?.items ?? []);
  const clients = search.searching ? dedupeAdvertisersByTelegramIdentity(search.found).slice(0, 6)
    : known && !buyers.some(client => client.id === known.id) ? [known, ...buyers.slice(0, 5)] : buyers;

  const typed = contact.trim(), problem = typed ? saleProblem(sale, "who") : null, username = canonicalTelegramUsername(typed);
  // "Will be added" is promised only for what the server accepts, and says what exactly is saved.
  const hint = known ? known.totalSalesCount > 0 ? t("newSale.boughtBefore", { deals: counted(i18n, "deals", known.totalSalesCount) }) : t("newSale.noDealsYet")
    : problem ? t(problem) : !search.settled || clients.length ? undefined
      : username ? t("newSale.newClientUsername", { username }) : isAdSaleClientName(typed) ? t("newSale.newClientName", { name: typed }) : t("newSale.newClient");
  const details = externalSale || Boolean(selectedAdvertiserId) || Boolean(typed && !problem);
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
    <StepField label={t("newSale.client")} hint={hint} invalid={Boolean(saleProblem(sale, "who"))}>
      <input value={known?.displayName ?? contact} placeholder={t(externalSale ? "newSale.clientAnyPlaceholder" : "newSale.clientPlaceholder")}
        autoComplete="off" onChange={event => search.type(event.target.value)} />
    </StepField>
    {details && <div role="group" aria-label={t("newSale.details")}
      className={`mb-2 grid grid-flow-dense gap-x-2 ${leads ? "" : "grid-cols-2 sm:grid-cols-[148px_232px_minmax(0,1fr)]"}`}>
      {!leads && <StepField label={t("newSale.whatSold")} plain>
        <Select aria-label={t("newSale.whatSold")} value={externalSale ? "external" : "own"}
          onChange={event => { onEdit(); sale.setExternalSale(event.target.value === "external"); }}>
          <option value="own">{t("newSale.ownChannels")}</option>
          <option value="external">{t("newSale.externalChannels")}</option>
        </Select>
      </StepField>}
      {!leads && <div className="col-span-2 min-w-0 sm:col-span-1"><StepField label={t("newSale.originLabel")} plain>
        <Select aria-label={t("newSale.originLabel")} value={sale.saleOrigin} onChange={event => {
          originTouchedRef.current = true;
          onEdit();
          sale.setSaleOrigin(event.target.value as TelegramAdSaleOrigin);
        }}>
          {adSaleOriginOptions.map(option => <option key={option.value} value={option.value} data-icon-emoji={option.iconEmoji} data-icon-url={option.iconUrl}>
            {t(`newSale.origin.${option.value}`)}</option>)}
        </Select>
      </StepField></div>}
      <StepField label={t("newSale.seller")} plain>
        <MemberSelect control={Select} aria-label={t("newSale.seller")} value={sale.assignedMemberId} onChange={onSeller} unassignedLabel={t("newSale.noSeller")} />
      </StepField>
    </div>}
    {!search.searching && recent.isPending && <StepHint>{t("common.loading")}</StepHint>}
    {clients.length > 0 && <StepGroup title={t(search.searching ? "newSale.similar" : "newSale.recent")}>
      {clients.map(client => <StepRow key={client.id} avatar={<StepAvatar name={client.displayName} url={client.photoUrl} />}
        mark="radio" checked={client.id === selectedAdvertiserId}
        title={client.displayName} caption={[client.telegramUsername, client.totalSalesCount > 0 && counted(i18n, "deals", client.totalSalesCount)].filter(Boolean).join(" · ")}
        onClick={() => search.pick(client)} />)}
    </StepGroup>}
    {search.failed && <StepHint>{t("newSale.searchError")}</StepHint>}
  </>;
}
