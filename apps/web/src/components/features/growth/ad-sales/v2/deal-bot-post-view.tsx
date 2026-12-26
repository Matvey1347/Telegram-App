"use client";

import { useState } from "react";
import { Button } from "@/components/ui/v2/primitives";
import { StepHint } from "@/components/ui/v2/step-parts";
import { useDealText } from "../../use-deal-text";
import { AdSalePlacementBotActions } from "../ad-sale-placement-bot-actions";
import type { DealOverviewProps } from "../ad-sales-deal-overview";
import { hasLinkedPlacementPost } from "../ad-placement-lifecycle";
import { PlacementPostComposer, type PlacementManagedPostDraft } from "../placement-post/placement-post-composer";
import { hasPlacementPostContent } from "../placement-post/placement-post-content";
import { canCancelPlacement } from "./placement-stage";
import { usePending } from "./use-pending";

export type DealBot = { connected?: boolean; username?: string | null; workspaceId?: string | null };

/** Placements still ahead that have no post: only they receive the one from the bot. */
export const placementsWithoutPost = (sale: DealOverviewProps["sale"], now: number) => sale.placements.filter((placement) =>
  canCancelPlacement(placement) && !hasLinkedPlacementPost(placement) && Date.parse(placement.scheduledAt) > now);

/** One post from the bot for every placement that has none; it is shown before it is saved. */
export function DealBotPostView({ overview, bot, onSave, onPending }: {
  overview: DealOverviewProps; bot: DealBot; onSave: (placementIds: string[], draft: PlacementManagedPostDraft) => Promise<void>;
  onPending?: (pending: boolean) => void;
}) {
  const { t } = useDealText();
  const { sale, channels, saving } = overview;
  const [draft, setDraft] = useState<PlacementManagedPostDraft | null>(null);
  usePending(draft !== null, onPending);
  const [now] = useState(() => Date.now());
  const targets = placementsWithoutPost(sale, now);
  const names = targets.map((placement) => channels.get(placement.telegramChannelId)?.title ?? t("dealCard.channelFallback"));
  return <>
    <StepHint>{t("dealCard.bot.sharedHint", { channels: [...new Set(names)].join(", ") })}</StepHint>
    <div className="grid gap-2 py-3">
      <AdSalePlacementBotActions placementKey={`deal-${sale.id}`} channelTitle={names[0] ?? ""} workspaceId={bot.workspaceId}
        systemBotUsername={bot.username} systemBotConnected={bot.connected} draft={draft} onImported={setDraft} />
    </div>
    {draft && <>
      <PlacementPostComposer channelTitle={names[0] ?? ""} channelPhotoUrl={channels.get(targets[0]?.telegramChannelId)?.photoUrl} draft={draft}
        publishedPosts={[]} postsLoading={false} canCreate autoCreate={false} lockToDraft onLoadPublishedPosts={() => undefined}
        onChange={(next) => { if (next.draft) setDraft(next.draft); }} />
      <Button className="mt-4 w-full" loading={saving} disabled={!targets.length || !hasPlacementPostContent(draft)}
        onClick={() => void onSave(targets.map((placement) => placement.id), draft)}>{t("dealCard.bot.sharedSave", { count: targets.length })}</Button>
    </>}
  </>;
}
