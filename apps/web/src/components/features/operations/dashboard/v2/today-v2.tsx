"use client";

import { lazy, useEffect, useRef, useState } from "react";
import { LazyDealSheet } from "@/components/features/growth/ad-sales/v2/deal-sheet";
import { Settings } from "lucide-react";
import { CardActionsMenu, CardMenuLink } from "@/components/ui/card-actions-menu";
import { useFinanceValuationCurrency } from "@/providers/finance-display-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { DayBoard } from "./day-board";
import { TodayHero } from "./today-hero";
import styles from "./today-v2.module.css";
import { useDayCalendar } from "./use-day-calendar";
import { channelLocalDateKey } from "@/lib/features/growth/telegram-ad-sales";

// The deal window is large and opens on a tap only.
const SaleEditor = lazy(() =>
  import("@/components/features/telegram/publication-plan-calendar/publication-calendar-event-editor").then((module) => ({ default: module.PublicationCalendarEventEditor })));

/** Home screen of the v2 design. */
export function TodayV2() {
  const ru = useOptionalI18n()?.locale === "ru";
  const displayCurrency = useFinanceValuationCurrency();
  const [selected, setSelected] = useState<string | null>(null);
  const calendar = useDayCalendar(0, selected);
  const { now, timezone: timeZone, days } = calendar;
  const todayKey = channelLocalDateKey(now, timeZone);
  const observedToday = useRef(todayKey);
  useEffect(() => {
    if (observedToday.current === todayKey) return;
    observedToday.current = todayKey;
    setSelected(null);
  }, [todayKey]);
  const [saleId, setSaleId] = useState<string | null>(null);
  const closeSale = () => setSaleId(null);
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
      <DayBoard calendar={calendar} showPastDays onOpenSale={setSaleId} onNavigate={(day) => {
        const today = channelLocalDateKey(new Date(), timeZone);
        setSelected(day === today ? null : day);
      }} />
      {saleId && (
        <LazyDealSheet onClose={closeSale}>
          <SaleEditor
            event={{ id: saleId, adSaleId: saleId, kind: "AD", channelId: "", scheduledAt: days[0], title: "", slotId: null }}
            onClose={closeSale}
            displayCurrency={displayCurrency}
          />
        </LazyDealSheet>
      )}
    </div>
  );
}
