"use client";

import { useState } from "react";
import type { TelegramAdPlacementPostPlan } from "@telegram-system/shared";
import { PostChoice } from "@/components/features/telegram/post-choice/post-choice";
import { SendPostButton } from "@/components/features/telegram/post-choice/send-post-button";
import type { PostSource } from "@/components/features/telegram/post-choice/post-value";
import { StepHint } from "@/components/ui/v2/step-parts";
import { useDealText } from "../../use-deal-text";
import { renderAdSaleBotPreview } from "../ad-sale-invite-template";
import type { DealOverviewProps } from "../ad-sales-deal-overview";
import { hasLinkedPlacementPost } from "../ad-placement-lifecycle";
import type { PlacementManagedPostDraft } from "../placement-post/placement-post-composer";
import { canCancelPlacement } from "./placement-stage";
import { planToShow, storedPost, useDealPost } from "./use-deal-post";
import { usePending } from "./use-pending";
import { ViewFooter } from "./view-footer";

export type DealBot = { connected?: boolean; username?: string | null; workspaceId?: string | null };

const SOURCES: readonly PostSource[] = ["bot", "write", "later", "none"];

/** Placements still ahead that wait for a post. One left without a post on purpose does not. */
export const placementsWithoutPost = (sale: DealOverviewProps["sale"], now: number) => sale.placements.filter((placement) =>
  canCancelPlacement(placement) && !hasLinkedPlacementPost(placement) && placement.postPlan !== "NONE" && Date.parse(placement.scheduledAt) > now);

/** «Где пост?» asked once for every placement that has none. */
export function DealBotPostView({ overview, bot, adding, onSave, onPending }: {
  overview: DealOverviewProps; bot: DealBot; onSave: (placementIds: string[], draft?: PlacementManagedPostDraft, plan?: TelegramAdPlacementPostPlan) => Promise<boolean>;
  /** Opened by the button that adds a post. */
  adding?: boolean; onPending?: (pending: boolean) => void;
}) {
  const { t } = useDealText();
  const { sale, channels, saving } = overview;
  const [now] = useState(() => Date.now());
  const targets = placementsWithoutPost(sale, now);
  const names = targets.map((placement) => channels.get(placement.telegramChannelId)?.title ?? t("dealCard.channelFallback"));
  const post = useDealPost({ owner: `deal-${sale.id}`, bot, context: `Ad sale · ${names[0] ?? ""}`,
    stored: () => storedPost(null, planToShow(targets.length > 0 && targets.every((placement) => placement.postPlan === "LATER") ? "LATER" : null, adding)) });
  const { value } = post, answer = post.answer();
  usePending(post.touched, onPending);
  return <>
    <StepHint>{t("dealCard.bot.sharedHint", { channels: [...new Set(names)].join(", ") })}</StepHint>
    <PostChoice owner={post.owner} bot={post.bot} sources={SOURCES} value={value} workspaceId={bot.workspaceId} onChange={post.change}
      channel={{ title: names[0] ?? "", photoUrl: channels.get(targets[0]?.telegramChannelId)?.photoUrl }}
      underPreview={value.draft && <SendPostButton connected={bot.connected === true} draft={renderAdSaleBotPreview(value.draft)} />} />
    <ViewFooter error={overview.error} loading={saving} disabled={!targets.length || !answer.draft && !answer.plan}
      onClick={() => void onSave(targets.map((placement) => placement.id), answer.draft, answer.plan).then((done) => { if (done) post.saved(); })}>
      {t("dealCard.bot.sharedSave", { count: targets.length })}</ViewFooter>
  </>;
}
