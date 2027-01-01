"use client";

import type { RefObject } from "react";
import { useQuery } from "@tanstack/react-query";
import type { TelegramAdSaleOrigin, TelegramAdvertiser, TelegramLeadRotationChannel, TelegramLeadRotationClient } from "@telegram-system/shared";
import { MemberSelect, SELF_MEMBER } from "@/components/features/workspace/member-select";
import { SegmentedControl, Select } from "@/components/ui/v2/primitives";
import { StepAvatar, StepField, StepGroup, StepHint, StepRow } from "@/components/ui/v2/step-parts";
import { telegramAdSalesApi } from "@/lib/api";
import { telegramAdSalesKeys } from "@/lib/query-keys";
import { LeadRotationList } from "./lead-rotation";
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

export function WhoStep({ sale, search, originTouchedRef, onSeller, onEdit, workspaceId, timezone }: {
  sale: NewSale;
  workspaceId?: string;
  timezone?: string;
  search: ReturnType<typeof useClientSearch>;
  originTouchedRef: RefObject<boolean>;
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
    enabled: !leads,
  });
  const rotationQuery = !selectedAdvertiserId ? search.query.trim() : "";
  const rotationWaiting = !selectedAdvertiserId && search.query !== contact.trim().replace(/^@+/, "");
  const rotation = useQuery({
    queryKey: telegramAdSalesKeys.leadRotation(workspaceId, rotationQuery, selectedAdvertiserId),
    queryFn: () => telegramAdSalesApi.listLeadRotation(rotationQuery || undefined, selectedAdvertiserId ?? undefined),
    enabled: leads, staleTime: 30_000,
  });
  const chooseRotation = (client: TelegramLeadRotationClient, channel?: TelegramLeadRotationChannel) => {
    if (!channel && client.id === selectedAdvertiserId) return;
    if (channel && client.id === selectedAdvertiserId && (sale.clientLink?.channelId === channel.id || channel.link && !sale.clientLink?.fromPost && sale.clientLink?.linkId === channel.link.id)) return;
    onEdit(); search.pick(client);
    sale.setClientLink(channel ? { advertiserId: client.id, channelId: channel.id, linkId: channel.link?.id ?? "", label: channel.title, own: {}, ...(channel.link ? { urls: { [channel.link.id]: channel.link.url } } : {}) } : null);
  };
  const known = selectedAdvertiser?.id === selectedAdvertiserId ? selectedAdvertiser : null;
  const rotationClients = rotation.data && known && "channels" in known && !rotation.data.some(client => client.id === known.id)
    ? [known, ...rotation.data] : rotation.data;
  const selectedChannelId = sale.clientLink?.advertiserId === selectedAdvertiserId
    ? sale.clientLink?.channelId ?? rotationClients?.flatMap(client => client.channels).find(channel => channel.link?.id === sale.clientLink?.linkId)?.id : undefined;
  const buyers = recentBuyers(recent.data?.items ?? []);
  const clients = search.searching ? dedupeAdvertisersByTelegramIdentity(search.found as TelegramAdvertiser[]).slice(0, 6)
    : known && !buyers.some(client => client.id === known.id) ? [known, ...buyers.slice(0, 5)] : buyers;

  const typed = contact.trim(), problem = typed ? saleProblem(sale, "who") : null, username = canonicalTelegramUsername(typed);
  // "Will be added" is promised only for what the server accepts, and says what exactly is saved.
  const hint = known ? undefined : problem ? t(problem) : !search.settled || clients.length ? undefined
    : username ? t("newSale.newClientUsername", { username }) : isAdSaleClientName(typed) ? t("newSale.newClientName", { name: typed }) : t("newSale.newClient");
  const seller = <StepField label={t("newSale.seller")} plain>
    <MemberSelect control={Select} aria-label={t("newSale.seller")} value={sale.assignedMemberId || (sale.sellerChosen ? "" : SELF_MEMBER)} onChange={onSeller}
      selfLabel={t("newSale.sellerYou")} unassignedLabel={t("newSale.noSeller")} />
  </StepField>;
  return <>
    <div className="mb-3">
      <SegmentedControl ariaLabel={t("newSale.dealType")} value={leads ? "leads" : "sale"} tabs
        options={[{ value: "sale", label: t("newSale.regular") }, { value: "leads", label: t("adSale.leads") }]}
        onChange={value => {
          onEdit();
          sale.setLeads(value === "leads");
          if (value === "leads") sale.setExternalSale(false);
        }} />
    </div>
    <div className="grid grid-cols-2 gap-x-2">
      <StepField label={t("newSale.client")} invalid={Boolean(saleProblem(sale, "who"))}>
        <input value={known?.displayName ?? contact} placeholder={t(externalSale ? "newSale.clientAnyPlaceholder" : "newSale.clientPlaceholder")}
          autoComplete="off" onChange={event => search.type(event.target.value)} />
      </StepField>
      {leads ? seller : <StepField label={t("newSale.whatSold")} plain>
        <Select aria-label={t("newSale.whatSold")} value={externalSale ? "external" : "own"}
          onChange={event => { onEdit(); sale.setExternalSale(event.target.value === "external"); }}>
          <option value="own">{t("newSale.ownChannels")}</option>
          <option value="external">{t("newSale.externalChannels")}</option>
        </Select>
      </StepField>}
    </div>
    {hint && <div className="-mt-1 mb-2"><StepHint>{hint}</StepHint></div>}
    {!leads && <div className="grid grid-cols-2 gap-x-2">
      <StepField label={t("newSale.originLabel")} plain>
        <Select aria-label={t("newSale.originLabel")} value={sale.saleOrigin} onChange={event => {
          originTouchedRef.current = true;
          onEdit();
          sale.setSaleOrigin(event.target.value as TelegramAdSaleOrigin);
        }}>
          {adSaleOriginOptions.map(option => <option key={option.value} value={option.value} data-icon-emoji={option.iconEmoji} data-icon-url={option.iconUrl}
            data-selected-label={option.value === "DIRECT" || option.value === "DIRECT_EXTERNAL" || option.value === "COLLABORATOR_PRO" ? t(`newSale.originShort.${option.value}`) : undefined}>
            {t(`newSale.origin.${option.value}`)}</option>)}
        </Select>
      </StepField>
      {seller}
    </div>}
    {leads && (rotationWaiting || rotation.isPending) && <StepHint>{t("common.loading")}</StepHint>}
    {leads && !rotationWaiting && rotation.isError && <StepHint>{t("newSale.rotation.error")}</StepHint>}
    {leads && !rotationWaiting && rotationClients && (rotationClients.length ? <LeadRotationList timezone={timezone} clients={rotationClients} selectedId={selectedAdvertiserId} selectedChannelId={selectedChannelId} choose={chooseRotation} /> : <StepHint>{t("newSale.rotation.empty")}</StepHint>)}
    {!leads && (search.loading || (!search.searching && recent.isPending)) && <StepHint>{t("common.loading")}</StepHint>}
    {!leads && clients.length > 0 && <div className="mt-3"><StepGroup title={t(search.searching ? "newSale.similar" : "newSale.recent")}>
      {clients.map(client => <StepRow key={client.id} avatar={<StepAvatar name={client.displayName} url={client.photoUrl} />}
        mark="radio" checked={client.id === selectedAdvertiserId}
        title={client.displayName} caption={[client.telegramUsername, client.totalSalesCount > 0 && counted(i18n, "deals", client.totalSalesCount)].filter(Boolean).join(" · ")}
        onClick={() => search.pick(client)} />)}
    </StepGroup></div>}
    {!leads && search.failed && <StepHint>{t("newSale.searchError")}</StepHint>}
  </>;
}
