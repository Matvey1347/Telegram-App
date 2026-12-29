"use client";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { Settings } from "lucide-react";
import { CardActionsMenu, CardMenuLink } from "@/components/ui/card-actions-menu";
import { useFinanceValuationCurrency } from "@/providers/finance-display-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { DayBoard } from "./day-board";
import { TodayHero } from "./today-hero";
import styles from "./today-v2.module.css";
import { useDayCalendar } from "./use-day-calendar";
import { boardStripDays } from "./day-calendar-model";
import { channelLocalDateKey } from "@/lib/features/growth/telegram-ad-sales";

// The deal window is large and opens on a tap only.
const SaleEditor = dynamic(() =>
  import("@/components/features/telegram/publication-plan-calendar/publication-calendar-event-editor").then((module) => module.PublicationCalendarEventEditor));

/** Home screen of the v2 design. */
export function TodayV2() {
  const ru = useOptionalI18n()?.locale === "ru";
  const displayCurrency = useFinanceValuationCurrency();
  const [selected, setSelected] = useState<string | null>(null);
  const calendar = useDayCalendar(0, selected);
  const { now, timezone: timeZone, days } = calendar;
  const stripDays = useMemo(() => {
    const aroundToday = boardStripDays(timeZone, now);
    return selected && !aroundToday.includes(selected)
      ? boardStripDays("UTC", new Date(`${selected}T12:00:00Z`), selected)
      : aroundToday;
  }, [now, selected, timeZone]);
  const [saleId, setSaleId] = useState<string | null>(null);
  const date = new Intl.DateTimeFormat(ru ? "ru-RU" : "en-US", { weekday: "long", day: "numeric", month: "long", timeZone });
  return (
    <div className={styles.page}>
      <div className={styles.head}>
        <h1><small suppressHydrationWarning>{date.format(now)}</small>{ru ? "Сегодня" : "Today"}</h1>
        <CardActionsMenu label={ru ? "Ещё" : "More"} triggerClassName="nx-more">
          <CardMenuLink href="/settings" label={ru ? "Настройки" : "Settings"} icon={<Settings size={16} />} />
        </CardActionsMenu>
      </div>
      <TodayHero />
      <DayBoard calendar={{ ...calendar, stripDays }} onOpenSale={setSaleId} onNavigate={(day) => {
        const today = channelLocalDateKey(new Date(), timeZone);
        setSelected(day === today ? null : day);
      }} />
      {saleId && (
        <SaleEditor
          event={{ id: saleId, adSaleId: saleId, kind: "AD", channelId: "", scheduledAt: days[0], title: "", slotId: null }}
          onClose={() => setSaleId(null)}
          displayCurrency={displayCurrency}
        />
      )}
    </div>
  );
}
