"use client";

import { ArrowLeft, ArrowRight } from "lucide-react";
import type { TelegramPublicationPlanCalendarEvent } from "@telegram-system/shared";
import { TelegramEntityAvatar } from "@/components/features/telegram/telegram/telegram-entity-avatar";
import { formatViewsInThousands } from "./publication-calendar-metrics";
import type { VpStrip } from "./publication-calendar-vp-strips";
import { useUiLocale, useUiText } from "@/i18n/ui-text";

const MAX_AVATARS = 3;

/** One stretched bar per multi-day VP above the week grid; it shares the 7-column grid, so it scrolls with the week. */
export function PublicationCalendarVpStrips({
  strips,
  onOpen,
}: {
  strips: VpStrip[];
  onOpen: (events: TelegramPublicationPlanCalendarEvent[]) => void;
}) {
  const tx = useUiText();
  const locale = useUiLocale();
  if (!strips.length) return null;
  return (
    <div
      className="grid grid-cols-7 gap-y-1 border-b border-slate-800/80 bg-[#111111] px-0 py-1"
      data-testid="vp-strips"
    >
      {strips.map((strip) => (
        <button
          key={strip.planKey}
          type="button"
          data-testid="vp-strip"
          onClick={() => onOpen(strip.events)}
          style={{
            gridColumn: `${strip.startColumn} / ${strip.endColumn + 1}`,
            gridRow: strip.row,
          }}
          className="mx-1 flex min-w-0 items-center gap-1.5 rounded-md border border-violet-700/80 bg-violet-950/30 px-1.5 py-1 text-left text-[10px] font-medium text-violet-50 hover:border-violet-500"
        >
          {strip.continuesBefore ? (
            <ArrowLeft size={11} className="shrink-0" aria-label={tx("Continues from the previous week")} />
          ) : null}
          <span className="shrink-0 font-semibold">{tx("VP")}</span>
          <span className="min-w-0 flex-1 truncate">{strip.title}</span>
          <span className="flex shrink-0 -space-x-1">
            {strip.events.slice(0, MAX_AVATARS).map((event) => (
              <TelegramEntityAvatar
                key={event.channelId}
                imageUrl={event.channelAvatarUrl}
                kind="channel"
                alt={event.channelTitle ?? tx("Channel")}
                size="xs"
              />
            ))}
          </span>
          {strip.events.length > MAX_AVATARS ? (
            <span className="shrink-0 text-neutral-300">+{strip.events.length - MAX_AVATARS}</span>
          ) : null}
          {strip.views != null ? (
            <span
              className="shrink-0 whitespace-nowrap tabular-nums"
              title={tx("Views in the first 72 hours, summed over all placements of this VP")}
            >
              {formatViewsInThousands(strip.views, locale)}
            </span>
          ) : null}
          {strip.continuesAfter ? (
            <ArrowRight size={11} className="shrink-0" aria-label={tx("Continues next week")} />
          ) : null}
        </button>
      ))}
    </div>
  );
}
