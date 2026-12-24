"use client";

import type { TelegramPublicationPlanCalendarEvent } from "@telegram-system/shared";
import { DisplayMoneyAmounts } from "@/components/ui/display-money-amount";
import { dealGroupAmount } from "./publication-calendar-deal-groups";
import { AdvertiserAvatar, EventMarker } from "./publication-calendar-slot-modal";

/** Compact marker of one deal tile: the buyer avatar, channel count and the deal amount. */
export function DealGroupMarker({ group }: { group: TelegramPublicationPlanCalendarEvent[] }) {
  if (group.length === 1) return <EventMarker event={group[0]} />;
  const amount = dealGroupAmount(group);
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-1 text-[10px] font-semibold text-neutral-200">
      <AdvertiserAvatar event={group[0]} label="Advertising" />
      <span>Ad</span>
      <span className="whitespace-nowrap tabular-nums" title="Channels in this deal">
        {group.length} кан.
      </span>
      {amount ? (
        <span className="whitespace-nowrap tabular-nums">
          <DisplayMoneyAmounts amounts={amount.amounts} />
          {amount.partial ? <span className="ml-0.5 font-normal text-neutral-400" title="Part of the deal in this slot">(часть)</span> : null}
        </span>
      ) : null}
    </span>
  );
}
