import { useMemo, useState } from "react";
import type { TelegramAdProduct, TelegramAdSale } from "@telegram-system/shared";
import { useAuth } from "@/hooks/use-auth";
import { useDashboardCalendars } from "@/lib/features/telegram/use-dashboard-calendar";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";
import type { PlacementDraft } from "../ad-sales-sale-detail-editors";
import { busyTimes, calendarWindows, ownTimes, placementOverlap, type DealTime } from "./placement-overlap";
import { draftProduct, withDraftTime } from "./placement-draft";
import { canCancelPlacement } from "./placement-stage";

/** Conflicts of the placements still ahead, by placement id, for the dates typed in the card. */
export function useDealOverlaps(sale: TelegramAdSale, drafts: PlacementDraft[], productsByChannelId: Record<string, TelegramAdProduct[]>) {
  const { workspace } = useAuth();
  const allowed = workspaceCan(workspace?.access, "dashboard.view");
  const [now] = useState(() => Date.now());
  const times = useMemo(() => sale.placements.filter((placement) => placement.status !== "CANCELLED" && !placement.deletedAt)
    .map((placement): DealTime => {
      const draft = drafts.find((item) => item.id === placement.id);
      const at = Date.parse(placement.publishedAt ?? withDraftTime(placement, draft).scheduledAt);
      const product = draftProduct(placement, draft, productsByChannelId);
      return { id: placement.id, channelId: placement.telegramChannelId, at, ahead: canCancelPlacement(placement) && at > now,
        topMinutes: product === undefined ? placement.topDurationMinutesSnapshot : product?.topDurationMinutes ?? null };
    }), [sale, drafts, productsByChannelId, now]);
  const ahead = useMemo(() => times.filter((item) => item.ahead), [times]);
  const windows = useMemo(() => calendarWindows(ahead.map((item) => item.at)), [ahead]);
  const calendars = useDashboardCalendars(workspace?.id ?? "", allowed ? ahead.map((item) => item.channelId) : [], windows);
  return useMemo(() => {
    const busy = windows.flatMap(({ from }, index) => calendars[index] ? busyTimes(calendars[index], sale, from) : []);
    return new Map(ahead.flatMap((item) => {
      const overlap = placementOverlap(item, [...busy, ...ownTimes(times, item.id)]);
      return overlap ? [[item.id, overlap] as const] : [];
    }));
  }, [ahead, times, windows, calendars, sale]);
}
export type DealOverlaps = ReturnType<typeof useDealOverlaps>;
