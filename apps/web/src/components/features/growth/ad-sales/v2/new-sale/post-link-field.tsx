"use client";

import { useEffect, useRef, useState } from "react";
import { Select } from "@/components/ui/v2/primitives";
import { StepField } from "@/components/ui/v2/step-parts";
import { telegramChannelsApi, type TelegramChannel } from "@/lib/api";
import { channelName } from "@/lib/channel-name";
import { useI18n } from "@/providers/i18n-provider";
import { PROMO_INVITE_LINK_TOKEN } from "../../../ad-campaigns/promo-invite-template";
import type { PlacementManagedPostDraft } from "../../placement-post/placement-post-composer";
import { isPostLink, postLinks, sameLink, withPostLink } from "./post-link";

type Request = { channelId: string; draft: PlacementManagedPostDraft };

/** The link the requests come through. A channel we manage gives its own new one, with approval of requests. */
export function PostLinkField({ draft, channels, linkName, onEdit, onChange }: {
  draft: PlacementManagedPostDraft; channels: TelegramChannel[]; linkName: string;
  /** The user began to change the link; a created one reaches `onChange` later. */
  onEdit: () => void; onChange: (draft: PlacementManagedPostDraft) => void;
}) {
  const { t } = useI18n();
  const links = postLinks(draft);
  const [typed, setTyped] = useState<string | null>(null), [chosen, setChosen] = useState("");
  const [created, setCreated] = useState<Record<string, string>>({});
  const [request, setRequest] = useState<Request | null>(null), [failed, setFailed] = useState<PlacementManagedPostDraft | null>(null);
  const latest = useRef<{ draft: PlacementManagedPostDraft | null; request: Request | null }>({ draft, request: null });
  useEffect(() => {
    const now = latest.current;
    now.draft = draft;
    return () => { now.draft = null; };
  }, [draft]);
  // Only the user knows which of several links is the client's.
  const current = links.length > 1 ? links.find(link => sameLink(link, chosen)) : links[0];
  const shown = !current || current === PROMO_INVITE_LINK_TOKEN ? "" : current;
  const working = request?.draft === draft;
  const channelId = working ? request.channelId : channels.find(channel => shown && created[channel.id] === shown)?.id ?? "";
  const put = (value: string) => {
    const link = value.trim();
    if (link && link !== shown && !isPostLink(link)) return;
    setTyped(null);
    if (!current || !link || link === shown) return;
    const next = /^https?:/i.test(link) ? link : `https://${link}`;
    setChosen(next);
    onChange(withPostLink(draft, current, next));
  };
  const choose = async (id: string) => {
    setFailed(null);
    if (!id) return;
    onEdit();
    if (created[id]) return put(created[id]);
    const mine: Request = { channelId: id, draft };
    latest.current.request = mine;
    setRequest(mine);
    // The answer belongs to the post it was asked for: after another post, an edit or a move it is only remembered.
    const stillHere = () => latest.current.request === mine && latest.current.draft === mine.draft;
    try {
      const { url } = await telegramChannelsApi.createInviteLink(id, { title: linkName.slice(0, 32), requestNeeded: true });
      setCreated(known => ({ ...known, [id]: url }));
      if (stillHere()) put(url);
    } catch { if (stillHere()) setFailed(draft); }
    setRequest(active => active === mine ? null : active);
  };
  if (!links.length) return <p role="status" className="mt-3 text-[13px] text-amber-300">{t("newSale.postHasNoLink")}</p>;
  const wrong = typed !== null && typed.trim() !== "" && !isPostLink(typed.trim());
  return <div className="pt-3">
    {links.length > 1 && <StepField label={t("newSale.clientLink")} plain hint={t("newSale.clientLinkHint")}>
      <Select aria-label={t("newSale.clientLink")} value={current ?? ""} disabled={working} onChange={event => { setTyped(null); setChosen(event.target.value); }}>
        <option value="" disabled hidden>{t("newSale.clientLinkChoose")}</option>
        {links.map(link => <option key={link} value={link}>{link}</option>)}
      </Select>
    </StepField>}
    {current && channels.length > 0 && <StepField label={t("newSale.leadChannel")} plain hint={working ? t("newSale.linkCreating") : t("newSale.leadChannelHint")}>
      <Select aria-label={t("newSale.leadChannel")} value={channelId} disabled={working} onChange={event => void choose(event.target.value)}>
        <option value="">{t("newSale.leadChannelOther")}</option>
        {channels.map(channel => <option key={channel.id} value={channel.id} data-icon-url={channel.photoUrl ?? undefined} data-icon-fallback={channel.title}>{channelName(channel.title)}</option>)}
      </Select>
    </StepField>}
    {failed === draft && <p role="alert" className="mb-2.5 text-sm text-rose-300">{t("newSale.linkFailed")}</p>}
    {current && <StepField label={t("newSale.postLink")} hint={wrong && <span role="alert" className="text-rose-300">{t("newSale.linkWrong")}</span>}>
      <input type="url" inputMode="url" placeholder="https://t.me/+…" value={typed ?? shown} disabled={working}
        onChange={event => { onEdit(); setTyped(event.target.value); }} onBlur={event => put(event.target.value)} />
    </StepField>}
  </div>;
}
