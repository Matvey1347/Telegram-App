"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { Settings } from "lucide-react";
import { CardActionsMenu, CardMenuLink } from "@/components/ui/card-actions-menu";
import { ErrorState, Skeleton } from "@/components/ui/primitives";
import { useFinanceValuationCurrency } from "@/providers/finance-display-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { DayBoard } from "./day-board";
import { TodayHero } from "./today-hero";
import styles from "./today-v2.module.css";
import { useDayCalendar } from "./use-day-calendar";
import { channelLocalDateKey } from "@/lib/features/growth/telegram-ad-sales";

// The deal window is large and opens on a tap only.
const SaleEditor = dynamic(() =>
  import("@/components/features/telegram/publication-plan-calendar/publication-calendar-event-editor").then((module) => module.PublicationCalendarEventEditor));

/** Home screen of the v2 design. */
export function TodayV2() {
  const ru = useOptionalI18n()?.locale === "ru";
  const displayCurrency = useFinanceValuationCurrency();
  const [skip, setSkip] = useState(0);
  const calendar = useDayCalendar(skip);
  const { now, timezone: timeZone, days } = calendar;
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
      {calendar.failed ? (
        <ErrorState text={ru ? "Не удалось загрузить календарь дня" : "Could not load the day calendar"} onRetry={calendar.retry} />
      ) : calendar.loading ? (
        <Skeleton className={styles.calendarSkeleton} />
      ) : <DayBoard calendar={calendar} onOpenSale={setSaleId} onNavigate={(day) => {
        const today = channelLocalDateKey(now, timeZone);
        setSkip(Math.round((Date.parse(`${day}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000));
      }} />}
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
