"use client";

import { useEffect, useRef } from "react";
import { normalizeClientLink, type TelegramAdvertiserLink } from "@telegram-system/shared";
import { Button } from "@/components/ui/v2/primitives";
import { StepField, StepGroup, StepHint } from "@/components/ui/v2/step-parts";
import { telegramAdSalesApi } from "@/lib/api";
import { useI18n } from "@/providers/i18n-provider";
import { PROMO_INVITE_LINK_TOKEN } from "../../../ad-campaigns/promo-invite-template";
import { creativeKey, type CreativeClient } from "../../ad-sale-client-link";
import { useClientChange } from "../../crm/crm-client-link-text";
import type { PlacementManagedPostDraft } from "../../placement-post/placement-post-composer";
import { ClientLinkChoice, useSaleLinks } from "./client-link-choice";
import { clientTarget, isPostLink, linkAddress, openPostLink, postAddresses, postLeadsTo, withPostLink } from "./post-link";

export function PostLinkField({ draft, client, onChange }: {
  draft: PlacementManagedPostDraft; client: CreativeClient;
  onChange: (draft: PlacementManagedPostDraft, link?: TelegramAdvertiserLink) => void;
}) {
  const { t } = useI18n();
  const id = client.advertiserId ?? "", links = useSaleLinks(id), save = useClientChange(id);
  const latest = useRef(draft);
  useEffect(() => { latest.current = draft; }, [draft]);
  const list = links.data ?? [], target = clientTarget(draft, list);
  const typed = openPostLink(draft)?.typed, url = typed?.trim() ?? "";
  const shown = target && target !== PROMO_INVITE_LINK_TOKEN ? target : "";
  const wrong = typed !== undefined && !isPostLink(url);
  const choose = (link?: TelegramAdvertiserLink) => {
    if (latest.current !== draft || links.isLoading || links.isError) return;
    const next = linkAddress(link?.url ?? url);
    const post = target && !postLeadsTo(draft, next) ? withPostLink(draft, target, next) : draft;
    onChange({ ...post, openLink: undefined, creativeLink: next,
      creativeFor: creativeKey({ advertiserId: client.advertiserId, linkId: link?.id }) }, link);
  };
  const submit = () => {
    const saved = list.find(link => normalizeClientLink(link.url) === normalizeClientLink(url));
    if (saved || !id) return choose(saved);
    save.mutate(() => telegramAdSalesApi.createAdvertiserLink(id, { url, channelName: url }), {
      onSuccess: link => choose(link as TelegramAdvertiserLink),
    });
  };
  return <StepGroup title={t("newSale.link.title")}>
    {links.isLoading ? <StepHint>{t("common.loading")}</StepHint> : links.isError ? <p role="alert">{t("newSale.link.failed")}</p> :
      <ClientLinkChoice links={list} selected={client.linkId} choose={link => { if (!save.isPending) choose(link); }} />}
    {!target && !links.isLoading && <StepHint>{t(postAddresses(draft).length > 1 ? "newSale.editAmbiguous" : "newSale.postHasNoLink")}</StepHint>}
    <StepField label={t("newSale.postLink")} hint={(wrong || save.errorKey) && <span role="alert" className="text-rose-300">{t(save.errorKey ?? "newSale.linkWrong")}</span>}>
      <input type="url" inputMode="url" placeholder="https://t.me/+…" value={typed ?? shown} disabled={save.isPending}
        onChange={event => { save.reset(); onChange({ ...draft, openLink: { link: "", typed: event.target.value } }); }} />
    </StepField>
    {typed !== undefined && <div className="flex flex-wrap gap-2">
      <Button disabled={wrong || save.isPending || links.isLoading || links.isError} onClick={submit}>{t("crmClients.links.save")}</Button>
      <Button variant="secondary" disabled={save.isPending} onClick={() => onChange({ ...draft, openLink: undefined })}>{t("newSale.linkKeep")}</Button>
    </div>}
  </StepGroup>;
}
