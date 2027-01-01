import type {
  TelegramAdSaleComputedPaymentStatus, TelegramAdAvailabilitySlot, DashboardAdPlacement, DashboardPublication, TelegramDashboardCalendar,
  TelegramPublicationPlanCalendarEvent, TelegramPublicationSlotOccurrence,
  TelegramAdvertisedChannel,
  EffectiveWorkspaceAccess,
} from "@telegram-system/shared";
import { boardRange } from "@/components/features/operations/dashboard/v2/day-calendar-model";
import { calendarDateKey, calendarDisplayTime } from "../publication-calendar-index";

export type Period = "day" | "week" | "threeWeeks" | "month" | "threeMonths";
export type Payment = TelegramAdSaleComputedPaymentStatus | "FREE" | "LEADS";
export type Event = TelegramPublicationPlanCalendarEvent & {
  payment?: Payment;
  leadsDeal?: boolean;
  /** Complete deal channel IDs, only when supplied by the authorized bounded read. */
  dealChannelIds?: string[];
  dealNetworkAssignments?: { channelId: string; networkId: string }[];
  advertisedChannels?: Pick<TelegramAdvertisedChannel, "title" | "photoUrl" | "channelId">[];
  status?: DashboardPublication["status"];
  placement?: DashboardAdPlacement;
  /** Estimate from loaded scheduled posts, not a confirmed observation. */
  scheduledTopMinutes?: number;
  time: string;
  conflict?: boolean;
};
export type Slot = TelegramPublicationSlotOccurrence & { channelId: string; top: boolean };
export const isOpenSlot = (slot: Slot, now: number) => slot.state === "AVAILABLE" && Date.parse(slot.scheduledAt) > now;
export type Day = { events: Event[]; slots: Slot[] };
export type Channel = { id: string; title: string; photoUrl?: string | null };

/** The API can hide ad or VP rows. Only infer from a complete, unrestricted owner view. */
export function canEstimateSchedule(access: EffectiveWorkspaceAccess | null | undefined) {
  if (!access?.isOwner || !Array.isArray(access.featureIds) || !Array.isArray(access.permissionKeys)) return false;
  return ["adSales.sales","advertising","channels"].every(feature => {
    if (!access.featureIds.includes(feature)) return false;
    const keys = access.permissionKeys;
    const own = keys.includes(feature+".editOwn") || keys.includes(feature+".deleteOwn");
    return !own || ["editAny","deleteAny","manage"].some(suffix=>keys.includes(feature+"."+suffix));
  });
}

export function offset(day: string, days: number, months = 0) {
  const d = new Date(day);
  if (months) d.setUTCMonth(d.getUTCMonth() + months, 1);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function shift(period: Period, day: string, direction: number) {
  if (period === "month" || period === "threeMonths")
    return offset(day, 0, direction * (period === "month" ? 1 : 3));
  return offset(day, direction * (period === "day" ? 1 : period === "week" ? 7 : 21));
}

export function calendarDays(period: Period, day: string) {
  const month = period === "month" || period === "threeMonths";
  const first = month ? day.slice(0, 8) + "01" : offset(day, -((new Date(day).getUTCDay() + 6) % 7));
  const end = shift(period === "day" ? "week" : period, first, 1);
  const days: string[] = [];
  for (let d = first; d < end; d = offset(d, 1)) days.push(d);
  return days;
}

// Split at month boundaries for the API's 62-day limit. Each boundary is
// separately converted in the workspace zone, including 23/25-hour days.
function readRanges(days: string[], limit = 31) {
  const ranges = [];
  for (let i = 0; i < days.length;) {
    const next = days.length > 62 ? days.findIndex((d,j) => j > i && d.endsWith("-01")) : -1;
    const end = Math.min(i + limit, next < 0 ? days.length : next);
    ranges.push(days.slice(i,end));
    i = end;
  }
  return ranges;
}

export function requestRanges(days: string[], timezone: string, limit?: number) {
  return readRanges(days, limit).map(range => boardRange(range, timezone));
}

/** A deal without money is either agreed as free or paid later by the number of join requests.
 * Only the latter is paid in parts: one recorded payment closes any other deal, whatever its price was. */
export function paymentOf(a: NonNullable<TelegramAdAvailabilitySlot["existingPlacement"]>): Payment | undefined {
  if (!(Number(a.saleReceivedAmount) > 0)) {
    if (a.dealKind === "LEADS") return "LEADS";
    if (a.financeSkipped) return "FREE";
  }
  if (a.paymentStatus === "PARTIALLY_PAID" && a.dealKind !== "LEADS") return "PAID";
  return a.paymentStatus ?? undefined;
}

export type Price = Pick<Event, "placementAmount" | "dealAmount">;

/** The price of an ad that is missing from the plan calendar, e.g. its channel has no schedule.
 * Like the plan calendar, it gives none for a free deal. */
export function priceOf(a: NonNullable<TelegramAdAvailabilitySlot["existingPlacement"]>): Price | undefined {
  const placementAmount = a.displayAgreedPrice ?? (a.agreedPrice && a.currency ? { amount: a.agreedPrice, currency: a.currency } : undefined);
  if (a.financeSkipped || !placementAmount || !(Number(placementAmount.amount) > 0)) return undefined;
  return a.saleAgreedAmount && a.settlementCurrency === placementAmount.currency
    ? { placementAmount, dealAmount: { amount: a.saleAgreedAmount, currency: a.settlementCurrency } } : { placementAmount };
}

export function combineCalendar(
  plans: TelegramPublicationPlanCalendarEvent[],
  batches: TelegramDashboardCalendar[],
  timezone: string,
  payments = new Map<string, Payment>(),
  mode: "available" | "overview" = "available",
  leadsDeals = new Set<string>(),
  scheduleComplete = false,
  now = Date.now(),
  prices = new Map<string, Price>(),
) {
  const days = new Map<string, Day>();
  const dayFor = (at: string) => {
    const key = calendarDateKey(at, timezone);
    const day = days.get(key) ?? { events: [], slots: [] };
    days.set(key, day);
    return day;
  };
  const time = (at: string) => calendarDisplayTime(at, timezone);
  const minute = (channel: string, at: string) => channel + ":" + at.slice(0,16);
  const events = new Map<string, Event>();
  const byPost = new Map<string, Event>();
  const bySlot = new Map<string, Event | null>();
  const busy = new Map<string, Event>();
  const top = new Map<string, [number, number][]>();
  for (const plan of plans) {
    if (plan.kind !== "VP") {
      events.set(plan.id, { ...plan, time: time(plan.scheduledAt) });
      continue;
    }
    // A plan assigned to several schedules can return the same publication
    // more than once. Its individual channel deliveries still occupy slots.
    const deliveries = plan.deliveries?.length ? plan.deliveries : [plan];
    for (const delivery of deliveries) {
      const { channelId, scheduledAt } = delivery;
      const id = plan.publicationId ? [plan.crossPromotionPlanId,plan.publicationId,channelId,scheduledAt].join(":") : plan.id;
      if (events.has(id)) continue;
      const event = { ...plan, id, channelId, scheduledAt, time:time(scheduledAt) };
      events.set(id,event);
      if ("managedPostId" in delivery && delivery.managedPostId) {
        byPost.set(channelId+":"+delivery.managedPostId,event);
      } else {
        const key = minute(channelId,scheduledAt);
        bySlot.set(key,bySlot.has(key) ? null : event);
      }
    }
  }
  for (const batch of batches) {
    const compositions = new Map((batch.dealCompositions ?? []).map(row => [row.adSaleId, row]));
    const advertised = new Map<string, Event["advertisedChannels"]>();
    for (const { placementIds, title, photoUrl, channelId } of batch.advertisedChannels ?? [])
      for (const id of placementIds) advertised.set(id, [...advertised.get(id) ?? [], { title, photoUrl, channelId }]);
    for (const placement of batch.placements) {
      const { id, channelId, publishedAt, adSaleId, title, topMinutes } = placement;
      // As on Today, keep the reserved minute unless delivery crossed local midnight.
      const scheduledAt = publishedAt && (mode==="available" || calendarDateKey(publishedAt,timezone) !== calendarDateKey(placement.scheduledAt,timezone))
        ? publishedAt : placement.scheduledAt;
      events.set(id, {
        kind: "AD", slotId: null, channelId, id, adSaleId, title: placement.partner?.name || title, ...events.get(id),
        avatarUrl: events.get(id)?.avatarUrl ?? placement.partner?.photoUrl,
        advertisedChannels: advertised.get(id),
        dealChannelIds: compositions.get(adSaleId)?.channelIds,
        dealNetworkAssignments: compositions.get(adSaleId)?.networkAssignments,
        scheduledAt, time: time(scheduledAt), placement,
      });
      if (topMinutes) {
        const start = Date.parse(publishedAt ?? scheduledAt);
        const intervals = top.get(channelId) ?? [];
        intervals.push([start, start + topMinutes * 60000]);
        top.set(channelId, intervals);
      }
    }
  }
  for (const batch of batches) {
    for (const post of batch.publications) {
      const { id, channelId, at, title, kind, status } = post;
      const match = kind === "VP" ? byPost.get(channelId+":"+id) ?? bySlot.get(minute(channelId,at)) : events.get(id);
      if (match) match.status = status;
      else {
        const promotion = kind === "VP" ? post.promotion : null;
        const planId = promotion && !promotion.id.startsWith("folder:") && promotion.id.includes(":") ? promotion.id.split(":")[0] : undefined;
        events.set(id, { id, channelId, title, kind, status, scheduledAt: at, time: time(at), slotId: null,
          crossPromotionPlanId:planId, avatarUrl:promotion?.partner?.photoUrl });
      }
    }
  }
  const futurePosts = new Map<string, number[]>();
  for (const batch of batches) for (const post of batch.publications) {
    if (post.status !== "SCHEDULED" || Date.parse(post.at) <= now) continue;
    const times = futurePosts.get(post.channelId) ?? [];
    times.push(Date.parse(post.at));
    futurePosts.set(post.channelId,times);
  }
  for (const times of futurePosts.values()) times.sort((a,b)=>a-b);
  for (const event of events.values()) {
    if (!scheduleComplete || event.kind !== "AD" || !event.placement || event.placement.publishedAt || event.placement.reason === "UNPUBLISHED" ||
      event.placement.actualTopMinutes != null || event.placement.projectedTopMinutes != null) continue;
    const start = Date.parse(event.scheduledAt), times = futurePosts.get(event.channelId) ?? [];
    if (start <= now) continue;
    let low = 0, high = times.length;
    while (low < high) { const mid = (low+high) >> 1; if (times[mid] <= start) low = mid+1; else high = mid; }
    if (low < times.length) {
      const deleteAt = Date.parse(event.placement.plannedDeleteAt ?? "");
      event.scheduledTopMinutes = Math.max(0, (Math.min(times[low], Number.isFinite(deleteAt) ? deleteAt : Infinity) - start) / 60000);
    }
  }
  for (const event of [...events.values()].sort((a,b) => a.scheduledAt.localeCompare(b.scheduledAt))) {
    if (event.kind === "AD") {
      if (!event.placementAmount && !event.dealAmount && !event.amountUnspecified) Object.assign(event, prices.get(event.id));
      event.payment = payments.get(event.id); event.leadsDeal = leadsDeals.has(event.id) || !!event.placement?.leads;
    }
    dayFor(event.scheduledAt).events.push(event);
    const key = minute(event.channelId, event.scheduledAt);
    const previous = busy.get(key);
    if (previous) previous.conflict = event.conflict = true;
    busy.set(key, event);
  }
  for (const batch of batches) {
    for (const [channelId, slots] of Object.entries(batch.adSlotsByChannel)) {
      for (const slot of slots) {
        if (slot.kind !== "AD" || (mode==="available" && slot.state!=="AVAILABLE") || busy.has(minute(channelId, slot.scheduledAt))) continue;
        const at = Date.parse(slot.scheduledAt);
        dayFor(slot.scheduledAt).slots.push({
          ...slot, channelId, time: time(slot.scheduledAt),
          top: !!top.get(channelId)?.some(([a,b]) => at >= a && at < b),
        });
      }
    }
  }
  return days;
}
