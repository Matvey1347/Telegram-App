"use client";

import { Check, LoaderCircle, Send } from "lucide-react";
import { useTelegramSystemBotPostFlow } from "@/hooks/use-telegram-system-bot-post-flow";
import { Button } from "@/components/ui/v2/primitives";
import { StepHint } from "@/components/ui/v2/step-parts";
import { useI18n } from "@/providers/i18n-provider";
import { renderAdSaleBotPreview } from "../../ad-sale-invite-template";
import type { PlacementManagedPostDraft } from "../../placement-post/placement-post-composer";
import { hasPlacementPostContent } from "../../placement-post/placement-post-content";
import { systemBotConnectUrl } from "../../use-ad-sale-shared-post";

type Flow = Pick<ReturnType<typeof useTelegramSystemBotPostFlow>, "importStatus" | "sendStatus" | "error" | "startImport" | "send">;
export type SaleBot = { connected?: boolean; username?: string | null; workspaceId?: string | null };

/** "Get the post from the bot" and what happened to it. */
export function BotPost({ flow, bot, received, onStart }: { flow: Flow; bot: SaleBot; received: boolean; onStart?: () => void }) {
  const { t } = useI18n();
  const connect = systemBotConnectUrl(bot.username), name = bot.username?.replace(/^@+/, "");
  if (bot.connected !== true) return <div className="pt-3">
    <StepHint>{t("newSale.botNotConnected")}</StepHint>
    {connect && <a href={connect} target="_blank" rel="noreferrer" className="nx-btn mt-2 w-full" data-variant="secondary">{t("newSale.connectBot")}</a>}
  </div>;
  const waiting = flow.importStatus === "waiting";
  return <div className="pt-3">
    {received && !waiting && <p role="status" className="mb-2 flex items-center gap-2 text-[15px] font-[600] text-blue-300">
      <Check size={18} aria-hidden />{t("newSale.botReceived")}</p>}
    {waiting && <p role="status" className="mb-2 flex items-center gap-2 text-[15px]">
      <LoaderCircle size={18} aria-hidden className="shrink-0 animate-spin" />{t("newSale.botWaiting", { bot: name ? `@${name}` : t("newSale.systemBot") })}</p>}
    {waiting && name && <a href={`https://t.me/${encodeURIComponent(name)}`} target="_blank" rel="noreferrer" className="nx-btn w-full" data-variant="secondary">{t("newSale.openBot")}</a>}
    {!waiting && <Button variant={received ? "secondary" : "primary"} className="w-full" loading={flow.importStatus === "working"}
      onClick={() => { onStart?.(); void flow.startImport(); }}>{t(received ? "newSale.botAnother" : "newSale.botGet")}</Button>}
    {received && <Button variant="secondary" className="mt-2 w-full" loading={flow.sendStatus === "working"} onClick={() => void flow.send()}>
      {flow.sendStatus === "done" ? <Check size={18} aria-hidden /> : <Send size={18} aria-hidden />}{t(flow.sendStatus === "done" ? "newSale.sentToBot" : "newSale.sendToBot")}</Button>}
    {flow.error && <p role="alert" className="mt-2 text-sm text-rose-300">{t("newSale.botError")}</p>}
  </div>;
}

/** The same exchange for the post of one placement. */
export function PlacementBotPost({ placementKey, channel, bot, draft, inviteLinkUrl, onImported }: {
  placementKey: string; channel: string; bot: SaleBot; draft?: PlacementManagedPostDraft | null; inviteLinkUrl?: string;
  onImported: (draft: PlacementManagedPostDraft) => void;
}) {
  const flow = useTelegramSystemBotPostFlow({
    mode: "single", recoveryKey: `ad-sale-placement:${placementKey}`, importContext: `Ad sale · ${channel}`,
    workspaceId: bot.workspaceId, botUsername: bot.username, onImported,
    previewDraft: draft ? renderAdSaleBotPreview(draft, inviteLinkUrl) : null,
  });
  return <BotPost flow={flow} bot={bot} received={hasPlacementPostContent(draft)} />;
}
