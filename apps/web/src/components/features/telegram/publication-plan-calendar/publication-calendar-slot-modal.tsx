"use client";

import type { TelegramPublicationPlanCalendarEvent } from "@telegram-system/shared";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { TelegramEntityAvatar } from "@/components/features/telegram/telegram/telegram-entity-avatar";
import { formatCompactMoney } from "@/lib/features/finance/money";
import { Button, Modal } from "@/components/ui/primitives";
import { calendarDisplayTime, conflictingSlotEvents } from "./publication-calendar-index";

export function EventMarker({
  event,
  showTestBadge = event.channelIsTest,
  showDealAmount = true,
}: {
  event: TelegramPublicationPlanCalendarEvent;
  showTestBadge?: boolean;
  showDealAmount?: boolean;
}) {
  const dealAmount = showDealAmount && event.kind === "AD" ? event.dealAmount : undefined;
  const label = event.kind === "AD" ? "Advertising" : "VP";
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-semibold text-neutral-200">
      {event.avatarUrl ? (
        <TelegramEntityAvatar
          imageUrl={event.avatarUrl}
          kind="person"
          alt={label}
          size="xs"
        />
      ) : (
        <IconAvatar icon={event.avatarPresentation} label={label} size="xs" />
      )}
      <span>{event.kind === "AD" ? "Ad" : "VP"}</span>
      {dealAmount ? (
        <span className="whitespace-nowrap tabular-nums">
          {formatCompactMoney(dealAmount.amount, dealAmount.currency)}
        </span>
      ) : null}
      {event.kind === "VP" && event.observedViews != null ? (
        <span className="whitespace-nowrap tabular-nums" aria-label="Latest synced views" title="Latest synced views for available displayed placements">
          {event.observedViews > 0 && event.observedViews < 50
            ? "<0,1"
            : new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 }).format(event.observedViews / 1000)} тыс.
        </span>
      ) : null}
      {showTestBadge ? (
        <span
          data-testid="calendar-test-badge"
          className="rounded border border-amber-600/70 bg-amber-950/40 px-1 text-[9px] uppercase tracking-wide text-amber-200"
        >
          Test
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
  const conflict = conflictingSlotEvents(events).length > 0;
  return (
    <Modal
      open={events.length > 0}
      onClose={onClose}
      title={conflict ? "Slot conflict" : "Publications in this slot"}
      size="sm"
    >
      <p className="text-sm text-neutral-300">
        {conflict
          ? "More than one publication is booked in the same channel at this time. Open one to reschedule it."
          : "Several channels publish in this slot. Open one to edit it."}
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
              <EventMarker event={event} />
              <span className="truncate">{event.title}</span>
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
