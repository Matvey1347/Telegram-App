"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, Select } from "@/components/ui/v2/primitives";
import { StepField, StepHint } from "@/components/ui/v2/step-parts";
import { promosApi, telegramAdSalesApi, type Promo } from "@/lib/api";
import { useI18n } from "@/providers/i18n-provider";
import { postFromPromo } from "../../../ad-campaigns/promo-form-model";
import type { PlacementManagedPostDraft } from "../../placement-post/placement-post-composer";
import { postLinks, sameLink, withPostLink } from "./post-link";

/** Who buys, and the link they gave: `mixed` is a shared post for placements with different links. */
export type CreativeClient = { advertiserId: string | null; linkId?: string; mixed?: boolean };

const address = (url: string) => url.startsWith("@") ? `https://t.me/${url.slice(1)}` : /^https?:\/\//i.test(url) ? url : `https://${url}`;

/** A «Заливы» creative: the client's own first, then the free ones, filtered by type. */
export function CreativePost({ workspaceId, client, draft, onChoose }: {
  workspaceId?: string | null; client: CreativeClient; draft?: PlacementManagedPostDraft | null; onChoose: (draft: PlacementManagedPostDraft) => void;
}) {
  const { t } = useI18n();
  const [type, setType] = useState("");
  const advertiserId = client.advertiserId ?? "";
  const promos = useQuery({
    queryKey: ["promos", "sale", workspaceId, advertiserId],
    queryFn: async () => (await promosApi.listPage({ isLeads: true, forAdvertiserId: advertiserId, archived: false, page: 1, pageSize: 100 })).items,
  });
  // The same read as the choice of the link on the price step.
  const links = useQuery({
    queryKey: ["telegram-advertiser-links", advertiserId, false],
    queryFn: () => telegramAdSalesApi.listAdvertiserLinks(advertiserId, false),
    enabled: Boolean(advertiserId),
  });
  const chosenLink = links.data?.find(link => link.id === client.linkId);
  const clientUrl = chosenLink && !client.mixed ? address(chosenLink.url) : null;

  const usable = (promos.data ?? []).filter(item => postFromPromo(item).text.trim() || postFromPromo(item).mediaItems?.length);
  const types = [...new Set(usable.filter(item => !item.advertiserId).flatMap(item => item.leadTypes ?? []))];
  const shown = [...usable.filter(item => item.advertiserId),
    ...usable.filter(item => !item.advertiserId && (!type || item.leadTypes?.includes(type)))];
  const chosen = usable.find(item => item.id === draft?.promoId);
  const found_ = draft && chosen ? postLinks(draft) : [];
  // What is still to be replaced: nothing once the client's link is in the post.
  const replaceable = clientUrl && !found_.some(link => sameLink(link, clientUrl)) ? found_ : [];

  const choose = (item: Promo) => {
    const next = { title: item.title, ...postFromPromo(item), promoId: item.id } as PlacementManagedPostDraft;
    const found = postLinks(next);
    onChoose(clientUrl && found.length === 1 ? withPostLink(next, found[0], clientUrl) : next);
  };

  return <div className="pt-3">
    {types.length > 0 && <div className="mb-2.5 flex flex-wrap gap-2" role="group" aria-label={t("newSale.creativeTypes")}>
      {types.map(item => <Button key={item} variant={type === item ? "primary" : "secondary"} aria-pressed={type === item}
        onClick={() => setType(type === item ? "" : item)}>{item}</Button>)}
    </div>}
    <StepField label={t("newSale.postCreative")} plain hint={promos.isError ? <span role="alert" className="text-rose-300">{t("newSale.creativesFailed")}</span>
      : promos.isLoading ? t("common.loading") : !shown.length ? t("newSale.noCreatives") : draft?.promoId && !chosen ? t("newSale.creativeForeign") : undefined}>
      <Select aria-label={t("newSale.postCreative")} value={chosen ? chosen.id : ""} disabled={!shown.length} onChange={event => {
        const item = shown.find(candidate => candidate.id === event.target.value);
        if (item) choose(item);
      }}>
        <option value="" disabled hidden>{t("newSale.chooseCreative")}</option>
        {shown.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
      </Select>
    </StepField>
    {client.mixed && chosen && <StepHint>{t("newSale.creativeMixedLinks")}</StepHint>}
    {draft && replaceable.length > 0 && <div className="mt-2">
      <StepHint>{t("newSale.creativeWhichLink", { name: chosenLink!.channelName })}</StepHint>
      {replaceable.map(link => <Button key={link} variant="secondary" className="mt-2 w-full break-all"
        onClick={() => onChoose(withPostLink(draft, link, clientUrl!))}>{link}</Button>)}
    </div>}
  </div>;
}
