"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, Select } from "@/components/ui/v2/primitives";
import { StepField, StepHint } from "@/components/ui/v2/step-parts";
import { promosApi, telegramAdSalesApi, type Promo } from "@/lib/api";
import { useI18n } from "@/providers/i18n-provider";
import { creativeKey, type CreativeClient } from "../../ad-sale-client-link";
import { postFromPromo } from "../../../ad-campaigns/promo-form-model";
import type { PlacementManagedPostDraft } from "../../placement-post/placement-post-composer";
import { postAddresses, postLeadsTo, postLinks, withPostLink } from "./post-link";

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
    // Every page: the creative pinned to this client may be anywhere in the list.
    queryFn: async () => {
      const read = (page: number) => promosApi.listPage({ isLeads: true, forAdvertiserId: advertiserId, archived: false, page, pageSize: 100 });
      const first = await read(1);
      const rest = await Promise.all(Array.from({ length: Math.max(0, (first.pagination?.totalPages ?? 1) - 1) }, (_, index) => read(index + 2)));
      return [first, ...rest].flatMap(page => page.items);
    },
  });
  // The same read as the choice of the link on the price step.
  const links = useQuery({
    queryKey: ["telegram-advertiser-links", advertiserId, false],
    queryFn: () => telegramAdSalesApi.listAdvertiserLinks(advertiserId, false),
    enabled: Boolean(advertiserId),
  });
  const chosenLink = links.data?.find(link => link.id === client.linkId);
  const clientUrl = chosenLink && !client.mixed ? address(chosenLink.url) : null;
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
  const telegram = lacking ? postLinks(lacking) : [], replaceable = lacking && !telegram.length ? postAddresses(lacking) : telegram;

  const choose = (item: Promo) => {
    const next = { title: item.title, ...postFromPromo(item), promoId: item.id, creativeFor: creativeKey(client), creativeLink: clientUrl ?? undefined } as PlacementManagedPostDraft;
    const own = postLinks(next);
    onChoose(clientUrl && own.length === 1 ? withPostLink(next, own[0], clientUrl) : next);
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
    {lacking && !replaceable.length && <p role="alert" className="mt-2 break-all text-[13px] text-amber-300">{t("newSale.creativeLinkAbsent")} {clientUrl}</p>}
    {draft && replaceable.length > 0 && <div className="mt-2">
      <StepHint>{t("newSale.creativeWhichLink", { name: chosenLink!.channelName })}</StepHint>
      {replaceable.map(link => <Button key={link} variant="secondary" className="mt-2 w-full break-all"
        onClick={() => onChoose(withPostLink(draft, link, clientUrl!))}>{link}</Button>)}
    </div>}
  </div>;
}
