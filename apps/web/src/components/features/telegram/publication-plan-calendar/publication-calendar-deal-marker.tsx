"use client";

import type { TelegramPublicationPlanCalendarEvent } from "@telegram-system/shared";
import { TelegramEntityAvatar } from "@/components/features/telegram/telegram/telegram-entity-avatar";
import { DisplayMoneyAmounts } from "@/components/ui/display-money-amount";
import { dealGroupAmount } from "./publication-calendar-deal-groups";
import { EventMarker } from "./publication-calendar-slot-modal";

const MAX_AVATARS = 3;

/** Compact marker of one deal tile: stacked channel avatars, channel count and the deal amount. */
export function DealGroupMarker({ group }: { group: TelegramPublicationPlanCalendarEvent[] }) {
  if (group.length === 1) return <EventMarker event={group[0]} />;
  const amount = dealGroupAmount(group);
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-1 text-[10px] font-semibold text-neutral-200">
      <span className="flex -space-x-1.5">
        {group.slice(0, MAX_AVATARS).map((event) => (
          <TelegramEntityAvatar
            key={event.id}
            imageUrl={event.channelAvatarUrl ?? undefined}
            kind="channel"
            alt="Channel"
            size="xs"
          />
        ))}
      </span>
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
