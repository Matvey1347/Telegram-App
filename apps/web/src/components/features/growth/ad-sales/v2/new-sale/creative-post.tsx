"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Select } from "@/components/ui/v2/primitives";
import { StepField } from "@/components/ui/v2/step-parts";
import { promosApi, type Promo } from "@/lib/api";
import { useI18n } from "@/providers/i18n-provider";
import { creativeKey, type CreativeClient } from "../../ad-sale-client-link";
import { listAllPromos } from "../../../ad-campaigns/all-promos";
import { postFromPromo } from "../../../ad-campaigns/promo-form-model";
import { PromoTypeBadge, findPromoType, promoTypeKey } from "../../../ad-campaigns/promo-type-badge";
import type { PlacementManagedPostDraft } from "../../placement-post/placement-post-composer";
import { linkAddress, postAddresses, postLeadsTo, withAllPostLinks } from "./post-link";
import { ChannelTypeField, useChannelCreatives, useCreativeUse } from "./channel-creatives";
import { useSaleLinks } from "./client-link-choice";

/** A «Заливы» creative: the client's own first, then the free ones; the type of the client's channel leaves only its creatives. */
export function CreativePost({ workspaceId, client, draft, onChoose }: {
  workspaceId?: string | null; client: CreativeClient; draft?: PlacementManagedPostDraft | null; onChoose: (draft: PlacementManagedPostDraft) => void;
}) {
  const { t } = useI18n();
  const [type, setType] = useState("");
  const advertiserId = client.advertiserId ?? "";
  const promos = useQuery({
    queryKey: ["promos", "sale", workspaceId, advertiserId],
    // Every page: the creative pinned to this client may be anywhere in the list.
    queryFn: () => listAllPromos({ isLeads: true, forAdvertiserId: advertiserId, archived: false }),
  });
  const links = useSaleLinks(advertiserId);
  const chosenLink = links.data?.find(link => link.id === client.linkId);
  const destination = client.url ?? chosenLink?.url;
  const clientUrl = destination && !client.mixed ? linkAddress(destination) : null;
  // Without the chosen link a copy would go out with the creative's own address.
  const waiting = Boolean(client.linkId) && !client.mixed && !chosenLink;
  const linkLost = waiting && (links.isError || Boolean(links.data));

  const channelId = client.mixed ? null : chosenLink?.channelId ?? client.channelId;
  const channel = useChannelCreatives(advertiserId, channelId);
  const channelType = channel.data?.promoType;
  const use = useCreativeUse(channel.data);

  const usable = (promos.data ?? []).filter(item => postFromPromo(item).text.trim() || postFromPromo(item).mediaItems?.length);
  const types = [...new Set(usable.filter(item => !item.advertiserId).flatMap(item => item.leadTypes ?? []))];
  const catalog = useQuery({ queryKey: ["promos", "lead-type-catalog"], queryFn: promosApi.leadTypeCatalog, enabled: usable.some(item => item.leadTypes?.length) });
  const badge = ([name]: string[] = []) => name && <span className="flex min-w-[30%] flex-1 justify-end"><PromoTypeBadge name={name} type={findPromoType(catalog.data, name)} /></span>;
  const ofType = (item: Promo, name: string) => item.leadTypes?.some(own => promoTypeKey(own) === promoTypeKey(name));
  const chosen = usable.find(item => item.id === draft?.promoId);
  // A creative pinned to this client needs no type, so one without a type still suits the channel.
  const suits = (item: Promo) => item.advertiserId ? !channelType || !item.leadTypes?.length || ofType(item, channelType)
    : !(channelType ?? type) || ofType(item, channelType ?? type);
  const suitable = usable.filter(suits);
  const listed = usable.filter(item => suitable.includes(item) || item === chosen);
  const shown = [...listed.filter(item => item.advertiserId), ...listed.filter(item => !item.advertiserId)];
  const stale = Boolean(chosen) && !client.mixed && (draft?.creativeFor !== creativeKey(client) || Boolean(client.linkId) && !draft?.creativeLink);
  // The client pays for requests through this very link, so the post must have it.
  const lacking = draft && chosen && !stale && clientUrl && !postLeadsTo(draft, clientUrl) ? draft : null;

  const choose = (item: Promo) => {
    const next = { title: item.title, ...postFromPromo(item), promoId: item.id, creativeFor: creativeKey(client), creativeLink: clientUrl ?? undefined } as PlacementManagedPostDraft;
    onChoose(clientUrl ? withAllPostLinks(next, clientUrl) : next);
  };

  return <div>
    {channelId && channel.data && <ChannelTypeField key={channelId} advertiserId={advertiserId} channelId={channelId} creatives={channel.data} />}
    {types.length > 0 && !channelType && !channel.isLoading && <div className="mb-2.5 flex flex-wrap gap-2" role="group" aria-label={t("newSale.creativeTypes")}>
      {types.map(item => <button key={item} type="button" aria-pressed={type === item} onClick={() => setType(type === item ? "" : item)}
        className={`inline-flex min-h-11 max-w-full items-center rounded-lg p-1 ${type === item ? "ring-2 ring-blue-500" : type ? "opacity-60" : ""}`}>
        <PromoTypeBadge name={item} type={findPromoType(catalog.data, item)} className="min-h-9 px-3 text-sm" />
      </button>)}
    </div>}
    <StepField label={t("postChoice.creative")} plain hint={promos.isError ? <span role="alert" className="text-rose-300">{t("postChoice.creativesFailed")}</span>
      : client.mixed ? <span role="alert" className="text-amber-300">{t("newSale.creativeMixedLinks")}</span>
      : linkLost ? <span role="alert" className="text-rose-300">{t("newSale.creativeLinkFailed")}</span>
      : promos.isLoading || waiting || channel.isLoading ? t("common.loading") : stale ? <span role="alert" className="text-amber-300">{t("newSale.creativeStale")}</span> : !suitable.length ? t(channelType ? "newSale.noCreativesOfType" : "newSale.noCreatives") : draft?.promoId && !chosen ? t("newSale.creativeForeign") : chosen && use(chosen.id)}>
      <Select aria-label={t("postChoice.creative")} value={chosen && !stale && !client.mixed ? chosen.id : ""} disabled={!shown.length || waiting || channel.isLoading || client.mixed} onChange={event => {
        const item = shown.find(candidate => candidate.id === event.target.value);
        if (item) choose(item);
      }}>
        <option value="" disabled hidden>{t("postChoice.chooseCreative")}</option>
        {shown.map(item => <option key={item.id} value={item.id} data-icon={item.iconPresentation} data-badge={badge(item.leadTypes)} data-option-meta={use(item.id)}>{item.title}</option>)}
      </Select>
    </StepField>
    {lacking && !postAddresses(lacking).length && <p role="alert" className="mt-2 break-all text-[13px] text-amber-300">{t("newSale.creativeLinkAbsent")} {clientUrl}</p>}
  </div>;
}
