"use client";

import { Check, FileText, LoaderCircle, Send, Sparkles } from "lucide-react";
import { useRef, useState } from "react";
import { TelegramPostDraftEditor } from "@/components/features/telegram/telegram/telegram-post-draft-editor";
import { telegramPreviewPlainText } from "@/components/features/telegram/telegram/telegram-post-preview-markup";
import { TelegramPostPreview } from "@/components/features/telegram/telegram/telegram-post-preview";
import type { useTelegramSystemBotPostFlow } from "@/hooks/use-telegram-system-bot-post-flow";
import { Button } from "@/components/ui/v2/primitives";
import { StepChoice, StepHint, StepIcon } from "@/components/ui/v2/step-parts";
import type { TelegramChannel } from "@/lib/api";
import { useI18n } from "@/providers/i18n-provider";
import { promoContainsInviteToken } from "../../../ad-campaigns/promo-invite-template";
import type { PlacementManagedPostDraft } from "../../placement-post/placement-post-composer";
import { hasPlacementPostContent } from "../../placement-post/placement-post-content";
import { systemBotConnectUrl } from "../../use-ad-sale-shared-post";
import type { CreativeClient } from "../../ad-sale-client-link";
import { CreativePost } from "./creative-post";
import { PostLinkField } from "./post-link-field";

type Flow = Pick<ReturnType<typeof useTelegramSystemBotPostFlow>, "importStatus" | "error" | "startImport" | "dropImport">;
export type SaleBot = { connected?: boolean; username?: string | null; workspaceId?: string | null };

/** The title is only a name in our lists, so it follows the first line of the text. */
export function titledPost(draft: PlacementManagedPostDraft): PlacementManagedPostDraft {
  const line = telegramPreviewPlainText(draft.text).split("\n").find(part => part.trim())?.trim();
  return { ...draft, title: line?.slice(0, 120) || draft.title.trim() || "Advertising post" };
}

/** "Get the post from the bot" and what happened to it. */
function BotPost({ flow, bot, received }: { flow: Flow; bot: SaleBot; received: boolean }) {
  const { t } = useI18n();
  const connect = systemBotConnectUrl(bot.username), name = bot.username?.replace(/^@+/, "");
  if (bot.connected !== true) return <div className="pt-3">
    <StepHint>{t("newSale.botNotConnected")}</StepHint>
    {connect && <a href={connect} target="_blank" rel="noreferrer" className="nx-btn mt-2 w-full" data-variant="secondary">{t("newSale.connectBot")}</a>}
  </div>;
  const waiting = flow.importStatus === "waiting";
  return <div className="pt-3">
    {waiting && <p role="status" className="mb-2 flex items-center gap-2 text-[15px]">
      <LoaderCircle size={18} aria-hidden className="shrink-0 animate-spin" />{t("newSale.botWaiting", { bot: name ? `@${name}` : t("newSale.systemBot") })}</p>}
    {waiting && name && <a href={`https://t.me/${encodeURIComponent(name)}`} target="_blank" rel="noreferrer" className="nx-btn w-full" data-variant="secondary">{t("newSale.openBot")}</a>}
    {!waiting && <Button variant={received ? "secondary" : "primary"} className="w-full" loading={flow.importStatus === "working"}
      onClick={() => void flow.startImport()}>{t(received ? "newSale.botAnother" : "newSale.botGet")}</Button>}
    {flow.error && <p role="alert" className="mt-2 text-sm text-rose-300">{t("newSale.botError")}</p>}
  </div>;
}

/** Scrolls only the step: scrollIntoView would also move the window's own frame and hide its header. */
function scrollStepTo(target: HTMLElement | null) {
  let box = target?.parentElement;
  while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
  if (target && box) box.scrollTop += target.getBoundingClientRect().top - box.getBoundingClientRect().top;
}

/** One post: where it comes from, then only its preview; everything else is behind "Edit". */
export function PostPanel({ draft, flow, bot, channel, attached, leads, linkChannels, linkName, workspaceId, client, onChange, onCreative, onDetach }: {
  draft?: PlacementManagedPostDraft | null; flow: Flow; bot: SaleBot; channel?: TelegramChannel; attached?: boolean;
  /** Requests are sold: a saved creative is offered too, and the link they come through is asked. */
  leads: boolean; linkChannels: TelegramChannel[]; linkName: string; workspaceId: string; client: CreativeClient;
  onChange: (draft: PlacementManagedPostDraft) => void; onCreative: () => void; onDetach?: () => void;
}) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false), [way, setWay] = useState<"bot" | "creative">(draft?.promoId ? "creative" : "bot");
  const top = useRef<HTMLDivElement>(null);
  // Both views start with the preview, so it is brought back to the top when they change.
  const edit = () => { setEditing(!editing); requestAnimationFrame(() => scrollStepTo(top.current)); };
  const change = (next: PlacementManagedPostDraft) => onChange(titledPost(next));
  // The bot may still be waited for; what the user did last with the post is what stays.
  const changeByHand = (next: PlacementManagedPostDraft) => { flow.dropImport(); change(next); };
  if (attached) return <div className="flex min-h-16 items-center gap-3 py-2.5">
    <StepIcon Icon={FileText} tone="sky" />
    <span className="min-w-0 flex-1 text-[15px] font-[600]">{t("newSale.postExisting")}</span>
    <Button variant="secondary" onClick={onDetach}>{t("newSale.detachPost")}</Button>
  </div>;
  const received = hasPlacementPostContent(draft), waiting = flow.importStatus === "waiting" || flow.importStatus === "working";
  const preview = { channelTitle: channel?.title ?? "", channelPhotoUrl: channel?.photoUrl };
  return <>
    {leads && <StepChoice label={t("newSale.postFrom")} value={way} onChange={setWay} options={[
      { value: "bot", title: t("newSale.postBot"), caption: t("newSale.postBotHint"), Icon: Send, tone: "sky" },
      { value: "creative", title: t("newSale.postCreative"), caption: t("newSale.postCreativeHint"), Icon: Sparkles, tone: "sky" }]} />}
    {leads && way === "creative" && <CreativePost workspaceId={workspaceId} client={client} draft={draft} onChoose={next => {
      onCreative(); changeByHand(next);
    }} />}
    {way === "bot" && (!received || waiting || editing || leads || flow.error) && <BotPost flow={flow} bot={bot} received={received} />}
    {draft && (received || editing) && <div ref={top} className="pt-3">
      {received && <p role="status" className="mb-2 flex items-center gap-2 text-[15px] font-[600] text-blue-300"><Check size={18} aria-hidden />{t("newSale.postReady")}</p>}
      {editing ? <TelegramPostDraftEditor stacked titleField="hidden" draft={draft} {...preview} textPlaceholder={t("newSale.postText")} onChange={next => changeByHand({ ...next, promoId: draft.promoId, creativeFor: draft.creativeFor, creativeLink: draft.creativeLink })} />
        : <TelegramPostPreview {...preview} text={draft.text} plainText={draft.plainText} formattedHtml={draft.formattedHtml} imageUrls={draft.imageUrls}
          mediaItems={draft.mediaItems} buttonRows={draft.buttonRows} captionLengthMax={4_096} messageLengthMax={4_096} />}
      <Button variant="secondary" className="mt-3 w-full" onClick={edit}>{t(editing ? "newSale.editDone" : "newSale.editPost")}</Button>
      {(leads || promoContainsInviteToken(draft)) && <PostLinkField draft={draft} channels={leads ? linkChannels : []} linkName={linkName} onEdit={flow.dropImport} onChange={change} />}
    </div>}
  </>;
}
