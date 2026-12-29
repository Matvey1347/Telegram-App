"use client";

import { useRef, useState } from "react";
import type { AddCrossPromotionPendingPublicationPayload, CrossPromotionPendingPlacement, CrossPromotionPlan } from "@telegram-system/shared";
import { hasPost } from "@/components/features/telegram/post-choice/post-value";
import { Button, Modal, Select } from "@/components/ui/v2/primitives";
import { DateInput, TimeInput } from "@/components/ui/primitives";
import { channelLocalDateKey, channelLocalTime, isValidZonedDateTimeInput, zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import { useUiText } from "@/i18n/ui-text";
import { PromotionPostEntry } from "./promotion-post-entry";
import { emptyCrossPromotionPost } from "./cross-promotion-plan-draft";

type SlotTime = { date: string; time: string };

/** Close a debt on our side with a post already used in this promotion. */
export function PendingPublicationModal({ plan, pending, timezone, onClose, onSubmit }: {
  plan: CrossPromotionPlan; pending: CrossPromotionPendingPlacement; timezone: string;
  onClose: () => void; onSubmit: (payload: AddCrossPromotionPendingPublicationPayload) => Promise<void>;
}) {
  const tx = useUiText();
  const [selected, setSelected] = useState("");
  const [times, setTimes] = useState<Record<string, SlotTime>>(() => Object.fromEntries(pending.placements.map((slot) => [slot.telegramChannelId, {
    date: channelLocalDateKey(slot.scheduledAt, timezone), time: channelLocalTime(slot.scheduledAt, timezone),
  }])));
  const [busy, setBusy] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const inFlight = useRef(false);
  const publications = plan.publicationPost.publisherPublications ?? [];
  const posts = publications
    .map((item) => ({ ...item, post: { ...emptyCrossPromotionPost(), ...item.post,
      title: item.post?.title ?? "", text: item.post?.text ?? "", imageUrls: item.post?.imageUrls ?? [], buttonRows: item.post?.buttonRows ?? [] } }))
    .filter(({ post }) => hasPost(post));
  const chosen = posts.find(({ id }) => id === selected);
  const channelName = (id: string) => pending.channelTitles?.[id] ?? plan.publisherResults.find((channel) => channel.telegramChannelId === id)?.title ?? tx("Channel {id}", { id });
  const build = (): AddCrossPromotionPendingPublicationPayload | null => {
    if (!chosen || !pending.placements.length) return null;
    const placements = pending.placements.map((slot) => {
      const value = times[slot.telegramChannelId];
      if (!value || !isValidZonedDateTimeInput(value.date, value.time)) return null;
      const unchanged = value.date === channelLocalDateKey(slot.scheduledAt, timezone) && value.time === channelLocalTime(slot.scheduledAt, timezone);
      const date = unchanged ? new Date(slot.scheduledAt) : zonedDateTimeToUtc(value.date, value.time, timezone), ms = date.getTime();
      if (!Number.isFinite(ms) || ms <= Date.now() || channelLocalDateKey(date, timezone) !== value.date || channelLocalTime(date, timezone) !== value.time) return null;
      const duration = slot.deleteAt ? Date.parse(slot.deleteAt) - Date.parse(slot.scheduledAt) : null;
      if (duration !== null && (!Number.isFinite(duration) || duration <= 0)) return null;
      return { ...slot, scheduledAt: date.toISOString(), ...(duration !== null ? { deleteAt: new Date(ms + duration).toISOString() } : {}) };
    });
    if (placements.some((item) => item === null)) return null;
    return { post: chosen.post, placements: placements.filter((item) => item !== null) };
  };
  const submit = async () => {
    const payload = build();
    if (!payload) { setInvalid(true); return; }
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true);
    try { await onSubmit(payload); onClose(); } catch { setUncertain(true); }
    finally { inFlight.current = false; setBusy(false); }
  };
  return <Modal open loading={busy} title={tx("Add the pending publication")} onClose={onClose} footer={
    <Button className="w-full" disabled={!chosen || uncertain} onClick={() => void submit()}>{tx("Schedule publication")}</Button>
  }>
    <p className="mb-3 text-sm text-neutral-300">{tx("Choose a post already used in this promotion and check the time for every channel.")}</p>
    {posts.length ? <Select aria-label={tx("Choose a post")} value={selected} onChange={(event) => { setSelected(event.target.value); setInvalid(false); }}>
      <option value="" hidden>{tx("Choose a post")}</option>
      {posts.map(({ id, post }, index) => <option key={id} value={id}>{post.title || tx("Publication {number}", { number: index + 1 })}</option>)}
    </Select> : <p role="status">{tx("Add a post to this promotion first.")}</p>}
    {chosen && <div className="mt-3"><PromotionPostEntry mode="preview" draft={chosen.post} channelTitle="" /></div>}
    <p className="my-3 text-xs text-amber-200">{tx("The suggested time is not reserved.")}</p>
    <div className="space-y-3">{pending.placements.map((slot) => {
      const name = channelName(slot.telegramChannelId), value = times[slot.telegramChannelId];
      const change = (patch: Partial<SlotTime>) => { setInvalid(false); setTimes((current) => ({ ...current, [slot.telegramChannelId]: { ...current[slot.telegramChannelId], ...patch } })); };
      return <div key={slot.telegramChannelId}><p className="mb-1 text-sm">{name}</p><div className="grid grid-cols-2 gap-2">
        <DateInput aria-label={tx("Date: {channel}", { channel: name })} todayDate={channelLocalDateKey(new Date(), timezone)} value={value.date} onChange={(event) => change({ date: event.target.value })} />
        <TimeInput aria-label={tx("Time: {channel}", { channel: name })} value={value.time} onChange={(event) => change({ time: event.target.value })} />
      </div></div>;
    })}</div>
    {invalid && <p role="alert" className="mt-3 text-sm text-rose-300">{tx("Choose a future date and time for every channel.")}</p>}
    {uncertain && <p role="alert" className="mt-3 text-sm text-amber-200">{tx("The result could not be confirmed. Close this window and check the promotion before trying again.")}</p>}
  </Modal>;
}
