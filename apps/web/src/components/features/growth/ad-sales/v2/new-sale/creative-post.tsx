"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, Select } from "@/components/ui/v2/primitives";
import { StepField } from "@/components/ui/v2/step-parts";
import { promosApi, type Promo } from "@/lib/api";
import { useI18n } from "@/providers/i18n-provider";
import { creativeKey, type CreativeClient } from "../../ad-sale-client-link";
import { postFromPromo } from "../../../ad-campaigns/promo-form-model";
import type { PlacementManagedPostDraft } from "../../placement-post/placement-post-composer";
import { clientTarget, linkAddress, postAddresses, postLeadsTo, withPostLink } from "./post-link";

import { useSaleLinks } from "./client-link-choice";

/** A «Заливы» creative: the client's own first, then the free ones, filtered by type. */
export function CreativePost({ workspaceId, client, draft, onChoose }: {
  workspaceId?: string | null; client: CreativeClient; draft?: PlacementManagedPostDraft | null; onChoose: (draft: PlacementManagedPostDraft) => void;
}) {
  const { t } = useI18n();
  const [type, setType] = useState("");
  const advertiserId = client.advertiserId ?? "";
  const promos = useQuery({
    queryKey: ["promos", "sale", workspaceId, advertiserId],
    // Every page: the creative pinned to this client may be anywhere in the list.
    queryFn: async () => {
      const read = (page: number) => promosApi.listPage({ isLeads: true, forAdvertiserId: advertiserId, archived: false, page, pageSize: 100 });
      const first = await read(1);
      const rest = await Promise.all(Array.from({ length: Math.max(0, (first.pagination?.totalPages ?? 1) - 1) }, (_, index) => read(index + 2)));
      return [first, ...rest].flatMap(page => page.items);
    },
  });
  const links = useSaleLinks(advertiserId);
  const chosenLink = links.data?.find(link => link.id === client.linkId);
  const clientUrl = chosenLink && !client.mixed ? linkAddress(chosenLink.url) : null;
  // Without the chosen link a copy would go out with the creative's own address.
  const waiting = Boolean(client.linkId) && !client.mixed && !chosenLink;
  const linkLost = waiting && (links.isError || Boolean(links.data));

  const usable = (promos.data ?? []).filter(item => postFromPromo(item).text.trim() || postFromPromo(item).mediaItems?.length);
  const types = [...new Set(usable.filter(item => !item.advertiserId).flatMap(item => item.leadTypes ?? []))];
  const shown = [...usable.filter(item => item.advertiserId),
    ...usable.filter(item => !item.advertiserId && (!type || item.leadTypes?.includes(type)))];
  const chosen = usable.find(item => item.id === draft?.promoId);
  const stale = Boolean(chosen) && !client.mixed && (draft?.creativeFor !== creativeKey(client) || Boolean(client.linkId) && !draft?.creativeLink);
  // The client pays for requests through this very link, so the post must have it.
  const lacking = draft && chosen && !stale && clientUrl && !postLeadsTo(draft, clientUrl) ? draft : null;

  const choose = (item: Promo) => {
    const next = { title: item.title, ...postFromPromo(item), promoId: item.id, creativeFor: creativeKey(client), creativeLink: clientUrl ?? undefined } as PlacementManagedPostDraft;
    const own = clientTarget(next, links.data ?? []);
    onChoose(clientUrl && own ? withPostLink(next, own, clientUrl) : next);
  };

  return <div>
    {types.length > 0 && <div className="mb-2.5 flex flex-wrap gap-2" role="group" aria-label={t("newSale.creativeTypes")}>
      {types.map(item => <Button key={item} variant={type === item ? "primary" : "secondary"} aria-pressed={type === item}
        onClick={() => setType(type === item ? "" : item)}>{item}</Button>)}
    </div>}
    <StepField label={t("postChoice.creative")} plain hint={promos.isError ? <span role="alert" className="text-rose-300">{t("postChoice.creativesFailed")}</span>
      : client.mixed ? <span role="alert" className="text-amber-300">{t("newSale.creativeMixedLinks")}</span>
      : linkLost ? <span role="alert" className="text-rose-300">{t("newSale.creativeLinkFailed")}</span>
      : promos.isLoading || waiting ? t("common.loading") : stale ? <span role="alert" className="text-amber-300">{t("newSale.creativeStale")}</span> : !shown.length ? t("newSale.noCreatives") : draft?.promoId && !chosen ? t("newSale.creativeForeign") : undefined}>
      <Select aria-label={t("postChoice.creative")} value={chosen && !stale && !client.mixed ? chosen.id : ""} disabled={!shown.length || waiting || client.mixed} onChange={event => {
        const item = shown.find(candidate => candidate.id === event.target.value);
        if (item) choose(item);
      }}>
        <option value="" disabled hidden>{t("postChoice.chooseCreative")}</option>
        {shown.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
      </Select>
    </StepField>
    {lacking && !postAddresses(lacking).length && <p role="alert" className="mt-2 break-all text-[13px] text-amber-300">{t("newSale.creativeLinkAbsent")} {clientUrl}</p>}
  </div>;
}
