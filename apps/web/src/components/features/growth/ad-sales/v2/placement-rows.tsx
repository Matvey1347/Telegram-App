"use client";

import { useEffect, useState } from "react";
import { StatusPill } from "@/components/ui/v2/primitives";
import { StepAvatar } from "@/components/ui/v2/step-parts";
import type { TelegramAdSale } from "@telegram-system/shared";
import { useI18n } from "@/providers/i18n-provider";
import { useDealText } from "../../use-deal-text";
import { hasLinkedPlacementPost, placementFormatLabel } from "../ad-placement-lifecycle";
import type { DealOverviewProps } from "../ad-sales-deal-overview";
import { withDraftFormat, withDraftTime } from "./placement-draft";
import { placementStage, stageTone } from "./placement-stage";
import { placementStateText } from "./sales-list-model";
import { useDealMoney } from "./use-deal-money";

/** «24 дек 16:15» in the placement's own time zone. */
export function placementDateText(at: string | number, timezone: string, locale?: string) {
  const text = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale === "ru" ? "ru" : "en-GB", { ...options, timeZone: timezone }).format(new Date(at));
  return `${text({ day: "numeric", month: "short" })} ${text({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}`;
}

/** The current moment, moving while a placement waits for its publication or deletion. */
export function useMinuteClock(sale: TelegramAdSale) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const running = () => sale.placements.some((placement) => placement.status !== "CANCELLED" && !placement.deletedAt &&
      Date.parse(placement.publishedAt ? placement.plannedDeleteAt ?? "" : placement.scheduledAt) > Date.now());
    if (!running()) return;
    const timer = window.setInterval(() => { setNow(Date.now()); if (!running()) window.clearInterval(timer); }, 30_000);
    return () => window.clearInterval(timer);
  }, [sale.placements]);
  return now;
}

/** One line per placement, each opens its own screen. */
export function PlacementRows({ sale, drafts, freeDeal, channels, productsByChannelId, onPlacement }: Pick<DealOverviewProps,
  "sale" | "drafts" | "freeDeal" | "channels" | "productsByChannelId" | "onPlacement">) {
  const { t, locale } = useDealText();
  const { t: say } = useI18n();
  const format = useDealMoney();
  const now = useMinuteClock(sale);
  return <section>
    {sale.placements.map((stored) => {
      const draft = drafts.find((item) => item.id === stored.id);
      const placement = withDraftTime(stored, draft);
      const channel = channels.get(placement.telegramChannelId);
      const name = channel?.title ?? t("dealCard.channelFallback");
      const stage = placementStage(placement);
      const formatName = placementFormatLabel(withDraftFormat(placement, draft, productsByChannelId), t);
      // A cleared price is saved as zero, so it is shown as zero.
      const price = freeDeal ? "0" : draft ? draft.agreedPrice || "0" : placement.agreedPrice;
      const noPost = stage !== "cancelled" && stage !== "completed" && !hasLinkedPlacementPost(placement);
      // Without a post nothing is about to go out, so there is nothing to count down to.
      const timer = stage === "cancelled" || noPost ? "" : placementStateText(placement, now, locale === "ru");
      const plan = noPost && placement.postPlan && say(placement.postPlan === "NONE" ? "postChoice.none" : "postChoice.later");
      return <button key={placement.id} type="button" onClick={() => onPlacement(placement.id)}
        className="nx-line flex min-h-16 w-full items-center gap-3 border-b border-neutral-800 py-2.5 text-left last:border-0">
        <span aria-hidden className="contents"><StepAvatar channel name={name} url={channel?.photoUrl} /></span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-3 text-[15px] font-[600]">
            <span className="min-w-0 wrap-anywhere">{name}</span>
            <span className="shrink-0 tabular-nums">{format(price, placement.currency)}</span>
          </span>
          <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[13px] text-neutral-500">
            <span className="min-w-0 flex-1 basis-36">
              {placementDateText(placement.publishedAt ?? placement.scheduledAt, placement.timezone, locale)}
              {[formatName, timer, plan].filter(Boolean).map((fact) => ` · ${fact}`)}
            </span>
            {/* «Забронировано» is what every placement is until something happens to it, so it is not said (owner, 24.12). */}
            {stage !== "booked" && <StatusPill tone={stageTone[stage]} value={t(`dealCard.placements.${stage}`)} />}
          </span>
        </span>
      </button>;
    })}
  </section>;
}
