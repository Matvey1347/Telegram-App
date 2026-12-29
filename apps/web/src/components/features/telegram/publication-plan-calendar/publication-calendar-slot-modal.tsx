"use client";

import type { TelegramPublicationPlanCalendarEvent } from "@telegram-system/shared";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { TelegramEntityAvatar } from "@/components/features/telegram/telegram/telegram-entity-avatar";
import { DisplayMoneyAmount } from "@/components/ui/display-money-amount";
import { Button, Modal } from "@/components/ui/primitives";
import { formatObservedCount, formatViewsInThousands } from "./publication-calendar-metrics";
import { calendarDisplayTime, conflictingSlotEvents } from "./publication-calendar-index";
import { useUiLocale, useUiText } from "@/i18n/ui-text";
import { useOptionalI18n } from "@/providers/i18n-provider";

/** Buyer (AD) or partner (VP) avatar of a calendar tile; falls back to the icon avatar. */
export function AdvertiserAvatar({
  event,
  label,
}: {
  event: TelegramPublicationPlanCalendarEvent;
  label: string;
}) {
  return event.avatarUrl ? (
    <TelegramEntityAvatar imageUrl={event.avatarUrl} kind="person" alt={label} size="xs" />
  ) : (
    <IconAvatar icon={event.avatarPresentation} label={label} size="xs" />
  );
}

export function EventMarker({
  event,
  showDealAmount = true,
}: {
  event: TelegramPublicationPlanCalendarEvent;
  showDealAmount?: boolean;
}) {
  const tx = useUiText();
  const locale = useUiLocale();
  const i18n = useOptionalI18n();
  const dealAmount = showDealAmount && event.kind === "AD" ? event.placementAmount ?? event.dealAmount : undefined;
  const label = event.kind === "AD" ? tx("Advertising") : tx("VP");
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-1 text-[10px] font-semibold text-neutral-200">
      <AdvertiserAvatar event={event} label={label} />
      <span>{event.kind === "AD" ? tx("Ad") : tx("VP")}</span>
      {event.kind === "VP" && event.crossPromotionDay && event.crossPromotionDay.count > 1 ? (
        <span className="whitespace-nowrap tabular-nums text-neutral-400" data-testid="vp-day-span"
          title={tx("One VP over several days; the views are the sum of all its placements")}>
          {event.crossPromotionDay.index}/{event.crossPromotionDay.count}
        </span>
      ) : null}
      {dealAmount ? (
        <span className="whitespace-nowrap tabular-nums">
          <DisplayMoneyAmount money={dealAmount} />
        </span>
      ) : null}
      {showDealAmount && event.amountUnspecified ? <span>{i18n?.t("dealCard.noSum") ?? "Amount not specified"}</span> : null}
      {event.kind === "VP" && event.observedViews != null ? (
        <span className="whitespace-nowrap tabular-nums" aria-label={tx("Latest synced views")} title={tx("Views in the first 72 hours, summed over all placements of this VP")}>
          {formatViewsInThousands(event.observedViews, locale)}
        </span>
      ) : null}
      {event.kind === "VP" && event.observedRequests != null ? (
        <span className="whitespace-nowrap tabular-nums" title={tx("Join requests on tracked links since the plan baseline")}>
          {tx("{count} requests", { count: formatObservedCount(event.observedRequests, locale) })}
        </span>
      ) : null}
      {event.kind === "VP" && event.observedSubscribers != null ? (
        <span className="whitespace-nowrap tabular-nums" title={tx("Subscribers after requests were admitted")}>
          {tx("{count} subs", { count: formatObservedCount(event.observedSubscribers, locale) })}
        </span>
      ) : null}
    </span>
  );
}

export function PublicationCalendarSlotModal({
  events,
  timezone,
  onClose,
  onOpenEvent,
}: {
  events: TelegramPublicationPlanCalendarEvent[];
  timezone: string;
  onClose: () => void;
  onOpenEvent: (event: TelegramPublicationPlanCalendarEvent) => void;
}) {
  const tx = useUiText();
  const conflict = conflictingSlotEvents(events).length > 0;
  return (
    <Modal
      open={events.length > 0}
      onClose={onClose}
      title={conflict ? tx("Slot conflict") : tx("Publications in this slot")}
      size="sm"
    >
      <p className="text-sm text-neutral-300">
        {conflict
          ? tx("More than one publication is booked in the same channel at this time. Open one to reschedule it.")
          : tx("Several channels publish in this slot. Open one to edit it.")}
      </p>
      <div className="mt-4 space-y-2">
        {events.map((event) => (
          <Button
            key={event.id}
            type="button"
            variant="secondary"
            className="flex w-full items-center justify-between gap-3"
            onClick={() => onOpenEvent(event)}
          >
            <span className="flex min-w-0 items-center gap-2">
              <TelegramEntityAvatar imageUrl={event.channelAvatarUrl} kind="channel" alt={tx("Channel")} size="xs" />
              <span className="truncate">{event.channelTitle ?? event.title}</span>
              <EventMarker event={event} />
            </span>
            <span className="shrink-0 text-xs text-neutral-400">
              {calendarDisplayTime(event.scheduledAt, timezone)}
            </span>
          </Button>
        ))}
      </div>
    </Modal>
  );
}
