"use client";

import { useRef, useState } from "react";
import type { AddCrossPromotionPendingPublicationPayload, CrossPromotionPendingPlacement, CrossPromotionPlan } from "@telegram-system/shared";
import { hasPost, type PostValue } from "@/components/features/telegram/post-choice/post-value";
import { PostChoice } from "@/components/features/telegram/post-choice/post-choice";
import type { PostChoiceBot } from "@/components/features/telegram/post-choice/use-post-choice-bot";
import { Button, Modal, Select } from "@/components/ui/v2/primitives";
import { DateInput, TimeInput } from "@/components/ui/primitives";
import { channelLocalDateKey, channelLocalTime, isValidZonedDateTimeInput, zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import { useUiText } from "@/i18n/ui-text";
import { useWorkspaceModalDrafts } from "@/hooks/use-workspace-modal-drafts";
import { selectedWorkspaceDraftScope } from "@/lib/workspace-modal-drafts";
import { emptyCrossPromotionPost } from "./cross-promotion-plan-draft";
import { stablePostFingerprint } from "./pending-publication-result";

type SlotTime = { date: string; time: string };
type PendingDraft = { selected: string; selectedFingerprint?: string; choice: PostValue; times: Record<string, SlotTime>; timezone?: string };
const validPost = (value: unknown) => value == null || typeof value === "object"
  && typeof (value as { title?: unknown }).title === "string" && typeof (value as { text?: unknown }).text === "string"
  && Array.isArray((value as { imageUrls?: unknown }).imageUrls) && (value as { imageUrls: unknown[] }).imageUrls.every((item) => typeof item === "string")
  && Array.isArray((value as { buttonRows?: unknown }).buttonRows);
const normalizePendingDraft = (value: unknown): PendingDraft | null => {
  if (!value || typeof value !== "object") return null;
  const draft = value as PendingDraft;
  if (typeof draft.selected !== "string" || (draft.selectedFingerprint !== undefined && typeof draft.selectedFingerprint !== "string")
    || (draft.timezone !== undefined && typeof draft.timezone !== "string")
    || !draft.choice || !["published", "write"].includes(draft.choice.source)
    || !validPost(draft.choice.draft) || !draft.times || typeof draft.times !== "object"
    || Object.values(draft.times).some((time) => !time || typeof time.date !== "string" || typeof time.time !== "string")) return null;
  if (draft.choice.kept && Object.values(draft.choice.kept).some((item) => item && !validPost(item.draft))) return null;
  return draft;
};
/** Restore each saved instant in the current workspace time zone. */
function restoreTimes(draft: PendingDraft, slots: CrossPromotionPendingPlacement["placements"], zone: string, defaults: Record<string, SlotTime>) {
  return Object.fromEntries(slots.map((slot) => {
    const saved = draft.times[slot.telegramChannelId], fallback = defaults[slot.telegramChannelId];
    if (!saved) return [slot.telegramChannelId, fallback];
    if (!draft.timezone || draft.timezone === zone || !isValidZonedDateTimeInput(saved.date, saved.time)) return [slot.telegramChannelId, saved];
    try {
      const unchanged = saved.date === channelLocalDateKey(slot.scheduledAt, draft.timezone) && saved.time === channelLocalTime(slot.scheduledAt, draft.timezone);
      const at = unchanged ? new Date(slot.scheduledAt) : zonedDateTimeToUtc(saved.date, saved.time, draft.timezone);
      if (!Number.isFinite(at.getTime()) || channelLocalDateKey(at, draft.timezone) !== saved.date || channelLocalTime(at, draft.timezone) !== saved.time) return [slot.telegramChannelId, saved];
      return [slot.telegramChannelId, { date: channelLocalDateKey(at, zone), time: channelLocalTime(at, zone) }];
    } catch { return [slot.telegramChannelId, saved]; }
  }));
}
const noBot: PostChoiceBot = { connected: false, username: null, waitingFor: "", take: async () => undefined,
  cancel: () => undefined, status: () => ({ state: "idle", failed: false, notListening: false }) };

/** Close a debt on our side with a new post or one already used in this promotion. */
export function PendingPublicationModal({ plan, pending, timezone, onClose, onSubmit }: {
  plan: CrossPromotionPlan; pending: CrossPromotionPendingPlacement; timezone: string;
  onClose: () => void; onSubmit: (payload: AddCrossPromotionPendingPublicationPayload) => Promise<void>;
}) {
  const tx = useUiText();
  const [zone] = useState(timezone);
  const [selected, setSelected] = useState("");
  const [selectedFingerprint, setSelectedFingerprint] = useState<string>();
  const [times, setTimes] = useState<Record<string, SlotTime>>(() => Object.fromEntries(pending.placements.map((slot) => [slot.telegramChannelId, {
    date: channelLocalDateKey(slot.scheduledAt, zone), time: channelLocalTime(slot.scheduledAt, zone),
  }])));
  const [busy, setBusy] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const inFlight = useRef(false);
  const [uploading, setUploading] = useState(false), uploadInFlight = useRef(false);
  const publications = plan.publicationPost.publisherPublications ?? [];
  const posts = publications
    .map((item) => ({ ...item, post: { ...emptyCrossPromotionPost(), ...item.post,
      title: item.post?.title ?? "", text: item.post?.text ?? "", imageUrls: item.post?.imageUrls ?? [], buttonRows: item.post?.buttonRows ?? [] } }))
    .filter(({ post }) => hasPost(post));
  const firstChannelId = pending.placements[0]?.telegramChannelId;
  const firstChannel = plan.publisherResults.find((channel) => channel.telegramChannelId === firstChannelId);
  const [choice, setChoice] = useState<PostValue>(() => ({ source: posts.length ? "published" : "write", draft: null }));
  const [draftWorkspace] = useState(selectedWorkspaceDraftScope);
  const initialDraft = useRef<PendingDraft>({ selected: "", choice: { source: posts.length ? "published" : "write", draft: null }, times, timezone: zone });
  const drafts = useWorkspaceModalDrafts<PendingDraft>({
    namespace: `mutual-promotion:pending:${pending.id}:draft`, workspaceId: draftWorkspace, open: true, enabled: true,
    schemaVersion: 1, singleDraft: true, value: { selected, selectedFingerprint, choice, times, timezone: zone }, normalize: normalizePendingDraft,
    createInitialValue: () => initialDraft.current,
    isMeaningful: (value) => Boolean(value.selected || hasPost(value.choice.draft) || hasPost(value.choice.kept?.write?.draft)
      || JSON.stringify(value.times) !== JSON.stringify(initialDraft.current.times)),
    onRestore: (value) => {
      const current = posts.find((item) => item.id === value.selected)?.post;
      const saved = value.choice.source === "published" ? value.choice.draft : value.choice.kept?.published?.draft;
      const unchanged = Boolean(value.selectedFingerprint && saved && stablePostFingerprint(saved) === value.selectedFingerprint);
      const restored = unchanged ? value.choice.source === "published" ? { ...value.choice, draft: current ?? null }
        : { ...value.choice, kept: { ...value.choice.kept, published: current ? { draft: current } : undefined } } : value.choice;
      setSelected(unchanged && !current ? "" : value.selected);
      setSelectedFingerprint(unchanged ? current && stablePostFingerprint(current) : value.selectedFingerprint);
      setChoice(restored); setTimes(restoreTimes(value, pending.placements, zone, initialDraft.current.times));
    },
  });
  const channelName = (id: string) => pending.channelTitles?.[id] ?? plan.publisherResults.find((channel) => channel.telegramChannelId === id)?.title ?? tx("Channel {id}", { id });
  const build = (): AddCrossPromotionPendingPublicationPayload | null => {
    if (!hasPost(choice.draft) || !choice.draft || !pending.placements.length) return null;
    const placements = pending.placements.map((slot) => {
      const value = times[slot.telegramChannelId];
      if (!value || !isValidZonedDateTimeInput(value.date, value.time)) return null;
      const unchanged = value.date === channelLocalDateKey(slot.scheduledAt, zone) && value.time === channelLocalTime(slot.scheduledAt, zone);
      const date = unchanged ? new Date(slot.scheduledAt) : zonedDateTimeToUtc(value.date, value.time, zone), ms = date.getTime();
      if (!Number.isFinite(ms) || ms <= Date.now() || channelLocalDateKey(date, zone) !== value.date || channelLocalTime(date, zone) !== value.time) return null;
      const duration = slot.deleteAt ? Date.parse(slot.deleteAt) - Date.parse(slot.scheduledAt) : null;
      if (duration !== null && (!Number.isFinite(duration) || duration <= 0)) return null;
      return { ...slot, scheduledAt: date.toISOString(), ...(duration !== null ? { deleteAt: new Date(ms + duration).toISOString() } : {}) };
    });
    if (placements.some((item) => item === null)) return null;
    return { post: choice.draft, placements: placements.filter((item) => item !== null) };
  };
  const submit = async () => {
    const payload = build();
    if (uploadInFlight.current) return;
    if (!payload) { setInvalid(true); return; }
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true);
    try { await onSubmit(payload); drafts.clearCurrentDraft(); onClose(); } catch { setUncertain(true); }
    finally { inFlight.current = false; setBusy(false); }
  };
  return <Modal open loading={busy || uploading} title={tx("Add the pending publication")} onClose={onClose} footer={
    <Button className="w-full" disabled={!hasPost(choice.draft) || uncertain || uploading} onClick={() => void submit()}>{tx("Schedule publication")}</Button>
  }>
    <p className="mb-3 text-sm text-neutral-300">{tx("Choose or write a post and check the time for every channel.")}</p>
    <PostChoice owner={pending.id} bot={noBot} sources={posts.length ? ["published", "write"] : ["write"]} value={choice} onChange={setChoice}
      channel={{ title: pending.channelTitles?.[firstChannelId ?? ""] ?? firstChannel?.title, photoUrl: firstChannel?.photoUrl }} channelId={firstChannelId}
      titles={{ published: tx("Post from this promotion") }} hints={{ published: tx("Choose a post already used in this promotion.") }}
      onMediaUploading={(active) => { uploadInFlight.current = active; setUploading(active); }} published={<Select aria-label={tx("Choose a post")} value={selected} onChange={(event) => {
        const id = event.target.value, post = posts.find((item) => item.id === id)?.post;
        setSelected(id); setSelectedFingerprint(post ? stablePostFingerprint(post) : undefined);
        setChoice((current) => ({ ...current, draft: post ?? null })); setInvalid(false);
      }}>
      <option value="" hidden>{tx("Choose a post")}</option>
      {posts.map(({ id, post }, index) => <option key={id} value={id}>{post.title || tx("Publication {number}", { number: index + 1 })}</option>)}
    </Select>} />
    <p className="my-3 text-xs text-amber-200">{tx("The suggested time is not reserved.")} {tx("Times are shown in {timezone}.", { timezone: zone })}</p>
    <div className="space-y-3">{pending.placements.map((slot) => {
      const name = channelName(slot.telegramChannelId), value = times[slot.telegramChannelId];
      const change = (patch: Partial<SlotTime>) => { setInvalid(false); setTimes((current) => ({ ...current, [slot.telegramChannelId]: { ...current[slot.telegramChannelId], ...patch } })); };
      return <div key={slot.telegramChannelId}><p className="mb-1 text-sm">{name}</p><div className="grid grid-cols-2 gap-2">
        <DateInput aria-label={tx("Date: {channel}", { channel: name })} todayDate={channelLocalDateKey(new Date(), zone)} value={value.date} onChange={(event) => change({ date: event.target.value })} />
        <TimeInput aria-label={tx("Time: {channel}", { channel: name })} value={value.time} onChange={(event) => change({ time: event.target.value })} />
      </div></div>;
    })}</div>
    {invalid && <p role="alert" className="mt-3 text-sm text-rose-300">{tx("Choose a future date and time for every channel.")}</p>}
    {uncertain && <p role="alert" className="mt-3 text-sm text-amber-200">{tx("The result could not be confirmed. Close this window and check the promotion before trying again.")}</p>}
  </Modal>;
}
