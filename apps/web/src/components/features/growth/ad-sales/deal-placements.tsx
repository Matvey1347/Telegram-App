"use client";

import { useState, type KeyboardEvent } from "react";
import type { TelegramAdProduct, TelegramAdSale } from "@telegram-system/shared";
import { CalendarDays, ExternalLink } from "lucide-react";
import { TelegramEntityAvatar } from "@/components/features/telegram/telegram/telegram-entity-avatar";
import { IconButton } from "@/components/ui/primitives";
import { StepAvatar } from "@/components/ui/v2/step-parts";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import type { TelegramChannel } from "@/lib/api";
import { buildTelegramPostsUrl } from "@/lib/features/telegram/telegram-posts-url";
import { isValidZonedDateTimeInput, zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import { formatDateTime } from "@/lib/date-format";
import { placementFormatId } from "./ad-format-choice";
import { hasLinkedPlacementPost, placementFormatLabel, placementRunWindow, placementTimer } from "./ad-placement-lifecycle";
import { PostMetrics } from "./ad-sale-post-metrics";
import { AdSalePlacementValue } from "./ad-sale-placement-value";
import { PlacementCountdown } from "./placement-countdown";
import { allowedSaleActions, type SaleActionKey } from "./sale-status-actions";
import { useDealText } from "../use-deal-text";
import type { PlacementDraft } from "./ad-sales-sale-detail-editors";
import { useUiText } from "@/i18n/ui-text";

export function useDeletePublications(sale: TelegramAdSale, onAction: (action: SaleActionKey) => Promise<void>) {
  const [deleting, setDeleting] = useState(false);
  // Its own job, or another one, owns the deal until it ends.
  const remove = !sale.activeJob && allowedSaleActions(sale).includes("delete-publications")
    ? async () => {
        setDeleting(true);
        try {
          await onAction("delete-publications");
        } finally {
          setDeleting(false);
        }
      }
    : undefined;
  return { deleting, remove };
}

/** A channel without a photo: its initials in v2, the generic icon in the classic design. */
export function DealChannelAvatar({ title, url }: { title: string; url?: string | null }) {
  return useIsV2()
    ? <StepAvatar channel name={title} url={url} size="sm" />
    : <TelegramEntityAvatar imageUrl={url} kind="channel" alt={title} size="sm" />;
}

export function DealPlacements({ sale, drafts, channels, productsByChannelId, onPlacement }: {
  sale: TelegramAdSale;
  drafts: PlacementDraft[];
  channels: Map<string, TelegramChannel>;
  productsByChannelId: Record<string, TelegramAdProduct[]>;
  /** Left out for a member who may not edit the deal: the placements are only shown. */
  onPlacement?: (placementId: string) => void;
}) {
  const tx = useUiText();
  const { t, locale } = useDealText();
  return (
    <div className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2">
      {sale.placements.map((placement) => {
        const draft = drafts.find((item) => item.id === placement.id);
        const linked = hasLinkedPlacementPost(placement);
        const product = draft?.telegramAdProductId !== placementFormatId(placement)
          ? productsByChannelId[placement.telegramChannelId]?.find((item) => item.id === draft?.telegramAdProductId)
          : undefined;
        const scheduledAt = draft && isValidZonedDateTimeInput(draft.date, draft.time)
          ? zonedDateTimeToUtc(draft.date, draft.time, draft.timezone).toISOString()
          : placement.scheduledAt;
        const p = { ...placement, scheduledAt };
        const format = product?.name ?? placementFormatLabel(p, t);
        // Only the phase is read here; it does not depend on the current time.
        const phase = linked ? placementTimer(p, 0)?.phase : undefined;
        return (
        <div
          key={p.id}
          {...(onPlacement && {
            role: "button",
            tabIndex: 0,
            onClick: () => onPlacement(p.id),
            onKeyDown: (event: KeyboardEvent) => {
              if (event.target !== event.currentTarget) return;
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onPlacement(p.id);
              }
            },
          })}
          className={`min-w-0 rounded-xl border border-neutral-800 bg-neutral-950 px-3 py-2.5 text-left ${onPlacement ? "cursor-pointer transition hover:border-neutral-700" : ""}`}
        >
          <div className="flex min-w-0 items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-2 truncate font-medium text-white">
                <DealChannelAvatar
                  title={channels.get(p.telegramChannelId)?.title ?? t("dealCard.channelFallback")}
                  url={channels.get(p.telegramChannelId)?.photoUrl}
                />
                <span className="truncate">
                  {channels.get(p.telegramChannelId)?.title ??
                    t("dealCard.channelFallback")}
                </span>
              </div>
            </div>
            {onPlacement && <IconButton
              type="button"
              aria-label={tx("Edit placement {name}", { name: channels.get(p.telegramChannelId)?.title ?? t("dealCard.channelFallback") })}
              onClick={(event) => {
                event.stopPropagation();
                onPlacement(p.id);
              }}
            />}
          </div>
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 break-words text-xs">
            <span className="inline-flex items-center gap-1.5 text-neutral-500">
              <CalendarDays size={13} className="shrink-0" aria-hidden="true" />
              {placementRunWindow(p, locale) ??
                tx("Scheduled {time}", { time: formatDateTime(p.scheduledAt, locale, p.timezone) })}
            </span>
            {format ? <span className="text-neutral-400">{tx("Format")}{" "}{format}</span> : null}
            {linked ? <PlacementCountdown placement={p} /> : null}
          </div>
          {linked ? <div className="mt-2 flex min-w-0 flex-wrap items-start justify-between gap-2 border-t border-neutral-800 pt-2 text-sm">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {phase !== "complete" && (p.publishedAt || p.telegramPostId) ? (
                  <span className="text-emerald-400">{tx("Post published")}</span>
                ) : null}
                {p.managedPostId ||
                p.telegramPostUrl ||
                p.managedPost?.telegramMessageUrls[0] ? (
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                    {p.managedPostId ? (
                      <a
                        href={buildTelegramPostsUrl({
                          channelId: p.telegramChannelId,
                          postId: p.managedPostId,
                          postView: "editor",
                        })}
                        onClick={(event) => event.stopPropagation()}
                        className="inline-flex items-center gap-1 text-blue-400 hover:text-blue-300 hover:underline"
                      >
                        {tx("Open in system")}{" "}<ExternalLink size={12} />
                      </a>
                    ) : null}
                    {phase !== "complete" &&
                    (p.telegramPostUrl ??
                      p.managedPost?.telegramMessageUrls[0]) ? (
                      <a
                        href={
                          p.telegramPostUrl ??
                          p.managedPost?.telegramMessageUrls[0]
                        }
                        target="_blank"
                        rel="noreferrer"
                        onClick={(event) => event.stopPropagation()}
                        className="inline-flex items-center gap-1 text-blue-400 hover:text-blue-300 hover:underline"
                      >
                        {tx("Open in Telegram")}{" "}<ExternalLink size={12} />
                      </a>
                    ) : null}
                  </div>
                ) : null}
              </div>
              {p.telegramPost ? (
                <PostMetrics
                  className="mt-1"
                  views={p.telegramPost.viewsCount}
                  reactions={p.telegramPost.reactionsCount}
                  forwards={p.telegramPost.forwardsCount}
                  comments={p.telegramPost.commentsCount}
                />
              ) : null}
            </div>
            <AdSalePlacementValue sale={sale} placement={p} />
          </div> : null}
        </div>
      ); })}
    </div>
  );
}
