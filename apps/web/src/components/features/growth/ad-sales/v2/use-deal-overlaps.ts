import { useMemo, useState } from "react";
import type { TelegramAdProduct, TelegramAdSale } from "@telegram-system/shared";
import { useAuth } from "@/hooks/use-auth";
import { isValidZonedDateTimeInput, zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import { useDashboardCalendar } from "@/lib/features/telegram/use-dashboard-calendar";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";
import type { PlacementDraft } from "../ad-sales-sale-detail-editors";
import { busyTimes, placementOverlap } from "./placement-overlap";
import { canCancelPlacement } from "./placement-stage";

const DAY = 86_400_000;
/** The calendar answers for at most 62 days at once. */
const MAX_RANGE = 60 * DAY;

/** Conflicts of the placements still ahead, by placement id, for the dates typed in the card. */
export function useDealOverlaps(sale: TelegramAdSale, drafts: PlacementDraft[], productsByChannelId: Record<string, TelegramAdProduct[]>) {
  const { workspace } = useAuth();
  const allowed = workspaceCan(workspace?.access, "dashboard.view");
  const [now] = useState(() => Date.now());
  const ahead = useMemo(() => sale.placements.filter(canCancelPlacement).flatMap((placement) => {
    const draft = drafts.find((item) => item.id === placement.id);
    const at = draft && isValidZonedDateTimeInput(draft.date, draft.time)
      ? zonedDateTimeToUtc(draft.date, draft.time, draft.timezone).getTime() : Date.parse(placement.scheduledAt);
    const product = draft && draft.telegramAdProductId !== (placement.telegramAdProductId ?? "")
      ? productsByChannelId[placement.telegramChannelId]?.find((item) => item.id === draft.telegramAdProductId) : undefined;
    return at > now ? [{ id: placement.id, channelId: placement.telegramChannelId, at,
      topMinutes: product ? product.topDurationMinutes : placement.topDurationMinutesSnapshot }] : [];
  }), [sale, drafts, productsByChannelId, now]);
  // Whole days, so typing a time does not ask the server again.
  const first = Math.floor(Math.min(...ahead.map((item) => item.at)) / DAY) * DAY - 2 * DAY;
  const last = Math.min(Math.floor(Math.max(...ahead.map((item) => item.at)) / DAY) * DAY + 3 * DAY, first + MAX_RANGE);
  const channelIds = allowed ? ahead.map((item) => item.channelId) : [];
  const range = ahead.length ? { from: new Date(first).toISOString(), to: new Date(last).toISOString() } : { from: "", to: "" };
  const { data } = useDashboardCalendar(workspace?.id ?? "", channelIds, range);
  return useMemo(() => {
    const busy = data ? busyTimes(data, sale) : [];
    return new Map(ahead.flatMap((item) => {
      const overlap = placementOverlap(item, busy);
      return overlap ? [[item.id, overlap] as const] : [];
    }));
  }, [ahead, data, sale]);
}
export type DealOverlaps = ReturnType<typeof useDealOverlaps>;
