"use client";

import { useEffect, useRef } from "react";
import { normalizeClientLink, type TelegramAdvertiserLink } from "@telegram-system/shared";
import { Button } from "@/components/ui/v2/primitives";
import { StepField, StepGroup, StepHint } from "@/components/ui/v2/step-parts";
import { telegramAdSalesApi } from "@/lib/api";
import { useI18n } from "@/providers/i18n-provider";
import { creativeKey, type CreativeClient } from "../../ad-sale-client-link";
import { useClientChange } from "../../crm/crm-client-link-text";
import type { PlacementManagedPostDraft } from "../../placement-post/placement-post-composer";
import { ClientLinkChoice, useSaleLinks } from "./client-link-choice";
import { isPostLink, linkAddress, openPostLink, withAllPostLinks } from "./post-link";

export function PostLinkField({ draft, client, onChange }: {
  draft: PlacementManagedPostDraft; client: CreativeClient;
  onChange: (draft: PlacementManagedPostDraft, link?: TelegramAdvertiserLink) => void;
}) {
  const { t } = useI18n();
  const id = client.advertiserId ?? "", links = useSaleLinks(id), save = useClientChange(id);
  const latest = useRef(draft);
  useEffect(() => { latest.current = draft; }, [draft]);
  const list = links.data ?? [];
  const typed = openPostLink(draft)?.typed, url = typed?.trim() ?? "";
  const selected = typed === undefined ? client.linkId : undefined;
  const wrong = typed !== undefined && !isPostLink(url);
  const error = save.errorKey ?? (wrong && (url || !client.linkId) ? "newSale.linkWrong" : null);
  const choose = (link?: TelegramAdvertiserLink) => {
    if (latest.current !== draft || links.isLoading || links.isError) return;
    const next = linkAddress(link?.url ?? url);
    const post = withAllPostLinks(draft, next);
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
      <ClientLinkChoice links={list} selected={selected} choose={link => { if (!save.isPending) choose(link); }} />}
    {selected ? <div className="pt-3"><Button variant="secondary" onClick={() => onChange({ ...draft, openLink: { link: "", typed: "" } })}>
      {t("newSale.enterOwnLink")}
    </Button></div> : <StepField label={t("newSale.postLink")} hint={error && <span role="alert" className="text-rose-300">{t(error)}</span>}>
      <input type="url" inputMode="url" placeholder="https://t.me/+…" value={typed ?? draft.creativeLink ?? ""} disabled={save.isPending}
        onChange={event => { save.reset(); onChange({ ...draft, openLink: { link: "", typed: event.target.value } }); }} />
    </StepField>}
    {typed !== undefined && <div className="flex flex-wrap gap-2">
      <Button disabled={wrong || save.isPending || links.isLoading || links.isError} onClick={submit}>{t("crmClients.links.save")}</Button>
      <Button variant="secondary" disabled={save.isPending} onClick={() => onChange({ ...draft, openLink: undefined })}>{t("newSale.linkKeep")}</Button>
    </div>}
  </StepGroup>;
}
