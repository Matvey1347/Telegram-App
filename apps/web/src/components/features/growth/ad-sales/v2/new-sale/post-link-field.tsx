"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Select } from "@/components/ui/v2/primitives";
import { StepField } from "@/components/ui/v2/step-parts";
import { type TelegramChannel } from "@/lib/api";
import { TelegramInviteLinkCreateInline } from "@/components/features/telegram/telegram/telegram-invite-link-create-inline";
import { channelName } from "@/lib/channel-name";
import { useI18n } from "@/providers/i18n-provider";
import { PROMO_INVITE_LINK_TOKEN } from "../../../ad-campaigns/promo-invite-template";
import type { PlacementManagedPostDraft } from "../../placement-post/placement-post-composer";
import { isPostLink, openPostLink, postLinks, sameLink, withPostLink } from "./post-link";

/** The link the requests come through. A channel we manage gives its own new one, with approval of requests. */
export function PostLinkField({ draft, channels, linkName, onEdit, onChange }: {
  draft: PlacementManagedPostDraft; channels: TelegramChannel[]; linkName: string;
  /** The user began to change the link; a created one reaches `onChange` later. */
  onEdit: () => void; onChange: (draft: PlacementManagedPostDraft) => void;
}) {
  const { t } = useI18n();
  const links = postLinks(draft);
  const [chosen, setChosen] = useState(""), [created, setCreated] = useState<Record<string, string>>({});
  const [creating, setCreating] = useState(false);
  const [request, setRequest] = useState<{ channelId: string } | null>(() => {
    const channelId = openPostLink(draft)?.channelId;
    return channelId ? { channelId } : null;
  });
  const latest = useRef<{ draft: PlacementManagedPostDraft | null; request: object | null }>({ draft, request });
  useEffect(() => {
    const now = latest.current;
    now.draft = draft;
    return () => { now.draft = null; };
  }, [draft]);
  const open = openPostLink(draft), typed = open?.typed;
  // Only the user knows which of several links is the client's.
  const current = links.length > 1 ? links.find(link => sameLink(link, open?.link ?? chosen)) : links[0];
  const shown = !current || current === PROMO_INVITE_LINK_TOKEN ? "" : current;
  const working = Boolean(request && open?.channelId === request.channelId);
  const channelId = working ? open?.channelId : channels.find(channel => !open && shown && created[channel.id] === shown)?.id ?? "";
  const put = (post: PlacementManagedPostDraft, link: string, value: string) => {
    const next = /^https?:/i.test(value) ? value : `https://${value}`;
    setChosen(next);
    onChange({ ...withPostLink(post, link, next), openLink: undefined });
  };
  /** The user says that the link the post has is the right one. */
  const keep = () => { setChosen(current ?? ""); onChange({ ...draft, openLink: undefined }); };
  const leave = () => {
    const value = typed?.trim();
    if (value === undefined || !current) return;
    if (value === shown) keep(); else if (isPostLink(value)) put(draft, current, value);
  };
  const choose = (id: string) => {
    if (!id || !current) return;
    onEdit();
    if (created[id]) return put(draft, current, created[id]);
    const mine = { channelId: id };
    latest.current.request = mine;
    setRequest(mine);
    onChange({ ...draft, openLink: { link: current, channelId: id } });
  };
  const field = useRef<HTMLInputElement>(null), typing = typed !== undefined;
  useEffect(() => {
    if (!typing) return;
    // On a phone a tap on "Next" may leave the cursor in the field, and the right link would still wait to be accepted.
    const end = (event: Event) => { if (event.target !== field.current) field.current?.blur(); };
    document.addEventListener("pointerdown", end);
    return () => document.removeEventListener("pointerdown", end);
  }, [typing]);
  if (!links.length) return <p role="status" className="mt-3 text-[13px] text-amber-300">{t("newSale.postHasNoLink")}</p>;
  const wrong = typed !== undefined && typed.trim() !== shown && !isPostLink(typed.trim());
  return <div className="pt-3">
    {links.length > 1 && <StepField label={t("newSale.clientLink")} plain hint={t("newSale.clientLinkHint")}>
      <Select aria-label={t("newSale.clientLink")} value={current ?? ""} disabled={Boolean(open && current)} onChange={event => {
        const link = event.target.value;
        setChosen(link);
        if (typed !== undefined) {
          if (isPostLink(typed.trim())) put(draft, link, typed.trim());
          else onChange({ ...draft, openLink: { link, typed } });
        }
      }}>
        <option value="" disabled hidden>{t("newSale.clientLinkChoose")}</option>
        {links.map(link => <option key={link} value={link}>{link}</option>)}
      </Select>
    </StepField>}
    {working && request && <TelegramInviteLinkCreateInline channelId={request.channelId} open initialTitle={linkName.slice(0, 32)}
      onPendingChange={setCreating}
      onCancel={() => { setRequest(null); onChange({ ...draft, openLink: undefined }); }}
      onCreated={({ url }) => {
        const id = request.channelId;
        setCreated(known => ({ ...known, [id]: url }));
        const { draft: now, request: last } = latest.current, asked = now && openPostLink(now);
        if (last === request && now && asked?.channelId === id) put(now, asked.link, url);
        setRequest(active => active === request ? null : active);
      }} />}
    {current && channels.length > 0 && <StepField label={t("newSale.leadChannel")} plain hint={working && creating ? t("newSale.linkCreating") : t("newSale.leadChannelHint")}>
      <Select aria-label={t("newSale.leadChannel")} value={channelId} disabled={working} onChange={event => void choose(event.target.value)}>
        <option value="">{t("newSale.leadChannelOther")}</option>
        {channels.map(channel => <option key={channel.id} value={channel.id} data-icon-url={channel.photoUrl ?? undefined} data-icon-fallback={channel.title}>{channelName(channel.title)}</option>)}
      </Select>
    </StepField>}
    <StepField label={t("newSale.postLink")} hint={wrong && <span role="alert" className="text-rose-300">{t("newSale.linkWrong")}</span>}>
      <input ref={field} type="url" inputMode="url" placeholder="https://t.me/+…" value={typed ?? shown} disabled={working}
        onChange={event => { onEdit(); const value = event.target.value;
          onChange({ ...draft, openLink: !current && !value ? undefined : { link: current ?? "", typed: value } }); }} onBlur={leave} />
    </StepField>
    {wrong && <div className="flex flex-wrap gap-2">
      {shown && <Button variant="secondary" onClick={keep}>{t("newSale.linkKeep")}</Button>}
    </div>}
  </div>;
}
