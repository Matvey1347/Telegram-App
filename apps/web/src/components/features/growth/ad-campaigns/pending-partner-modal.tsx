"use client";

import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { AddCrossPromotionPendingPublicationPayload, CrossPromotionPendingPlacement, CrossPromotionPlan } from "@telegram-system/shared";
import { hasPost } from "@/components/features/telegram/post-choice/post-value";
import { Button, Modal, Select } from "@/components/ui/v2/primitives";
import { channelOptionIcon } from "@/components/ui/option-icon";
import { promosApi, type TelegramChannel } from "@/lib/api";
import { useTelegramInviteLinkOptions } from "@/lib/features/telegram/use-telegram-invite-link-options";
import { useAppShellWorkspace } from "@/providers/app-shell-workspace";
import { useUiText } from "@/i18n/ui-text";
import { isOwnPromo, PromoPicker, usePromoChoices } from "./promo-picker";
import { renderSelectedPromoDraft } from "./promo-invite-template";
import { PromotionPostEntry } from "./promotion-post-entry";

/** Close the partner's debt with a promo and the link whose arrivals will be tracked. */
export function PendingPartnerModal({ plan, pending, channels, onClose, onSubmit }: {
  plan: CrossPromotionPlan; pending: CrossPromotionPendingPlacement; channels: TelegramChannel[];
  onClose: () => void; onSubmit: (payload: AddCrossPromotionPendingPublicationPayload) => Promise<void>;
}) {
  const tx = useUiText(), workspaceId = useAppShellWorkspace()?.workspaceId;
  const [channelId, setChannelId] = useState(pending.targetChannelId ?? "");
  const [promoId, setPromoId] = useState(""), [linkId, setLinkId] = useState("");
  const [busy, setBusy] = useState(false), [uncertain, setUncertain] = useState(false);
  const inFlight = useRef(false);
  const choices = usePromoChoices(channelId, true);
  const promo = useQuery({ queryKey: ["promos", "pending-promo", workspaceId, channelId, promoId],
    queryFn: () => promosApi.get(promoId), enabled: Boolean(channelId && promoId), staleTime: 30_000 });
  const links = useTelegramInviteLinkOptions({ channelId, selectedId: linkId, loadAllInitially: true });
  const channelLinks = links.links.filter((link) => link.telegramChannelId === channelId);
  const selectedLink = channelLinks.find((link) => link.id === linkId);
  const activePromos = (choices.isPlaceholderData ? [] : choices.data ?? []).filter((item) => !item.archivedAt && item.status !== "archived" && isOwnPromo(item));
  const selectedPromo = activePromos.find((item) => item.id === promoId);
  const post = selectedPromo && promo.data?.id === promoId && !promo.isPlaceholderData && selectedLink ? renderSelectedPromoDraft(promo.data, selectedLink.url) : null;
  const containsLink = post && selectedLink && ([post.text, post.plainText, post.formattedHtml].some((text) => text?.includes(selectedLink.url))
    || post.buttonRows.some((row) => row.some((button) => button.url.includes(selectedLink.url))));
  const ready = Boolean(post && hasPost(post) && containsLink && !promo.isFetching && !links.loading && !links.error);
  const submit = async () => {
    if (!ready || !post || inFlight.current) return;
    inFlight.current = true; setBusy(true);
    const repeated = plan.targets?.some((target) => target.telegramChannelId === channelId)
      || plan.pendingPlacements?.some((item) => item.id !== pending.id && item.side === "PARTNER" && item.targetChannelId === channelId);
    try { await onSubmit({ post, placements: [], target: { ...(repeated ? { clientId: pending.id } : {}), telegramChannelId: channelId, promoId, inviteLinkId: linkId } }); onClose(); }
    catch { setUncertain(true); }
    finally { inFlight.current = false; setBusy(false); }
  };
  return <Modal open loading={busy} title={tx("Add the pending publication")} onClose={onClose} footer={
    <Button className="w-full" disabled={!ready || uncertain} onClick={() => void submit()}>{tx("Add post")}</Button>
  }>
    <p className="mb-3 text-sm text-neutral-300">{tx("Choose the promo and invite link the partner will publish.")}</p>
    {pending.targetChannelId ? <p className="mb-3 text-sm">{pending.channelTitles?.[channelId] ?? channels.find((item) => item.id === channelId)?.title ?? tx("Channel {id}", { id: channelId })}</p>
      : <Select aria-label={tx("Choose a channel")} value={channelId} onChange={(event) => { setChannelId(event.target.value); setPromoId(""); setLinkId(""); }}>
        <option value="" hidden>{tx("Choose a channel")}</option>{channels.map((channel) => <option key={channel.id} value={channel.id} {...channelOptionIcon(channel)}>{channel.title}</option>)}
      </Select>}
    <div className="mt-3"><PromoPicker ariaLabel={tx("Choose a promo")} placeholder={tx("Choose a promo")} disabled={!channelId || choices.isLoading || choices.isPlaceholderData} value={promoId} onChange={setPromoId} promos={activePromos} /></div>
    <div className="mt-3"><Select aria-label={tx("Choose an invite link")} disabled={!channelId || links.loading} value={linkId} onChange={(event) => setLinkId(event.target.value)}>
      <option value="" hidden>{tx("Choose an invite link")}</option>{channelLinks.map((link) => <option key={link.id} value={link.id}>{link.name || link.url}</option>)}
    </Select></div>
    {channelId && (choices.isLoading || choices.isPlaceholderData || links.loading) && <p role="status" className="mt-3 text-sm text-neutral-300">{tx("Loading promos and links…")}</p>}
    {(choices.isError || promo.isError || links.error) && <p role="alert" className="mt-3 text-sm text-rose-300">{tx("Could not load the promo or invite link. Try again.")}</p>}
    {post && !containsLink && <p role="alert" className="mt-3 text-sm text-amber-200">{tx("The promo must contain the selected invite link.")}</p>}
    {post && <div className="mt-3"><PromotionPostEntry mode="preview" draft={post} channelTitle={pending.channelTitles?.[channelId] ?? channels.find((item) => item.id === channelId)?.title ?? plan.title} /></div>}
    {uncertain && <p role="alert" className="mt-3 text-sm text-amber-200">{tx("The result could not be confirmed. Close this window and check the promotion before trying again.")}</p>}
  </Modal>;
}
