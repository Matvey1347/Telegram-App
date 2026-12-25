"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ChartNoAxesCombined, Settings } from "lucide-react";
import { CardActionsMenu, CardMenuLink } from "@/components/ui/card-actions-menu";
import { ErrorState, Skeleton } from "@/components/ui/primitives";
import { useFinanceValuationCurrency } from "@/providers/finance-display-provider";
import { dashboardKeys } from "@/lib/query-keys";
import { useAuth } from "@/hooks/use-auth";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { DayBoard } from "./day-board";
import { DaySchedule } from "./day-schedule";
import { DayTodos } from "./day-todos";
import { TodayHero } from "./today-hero";
import styles from "./today-v2.module.css";
import { useDayCalendar } from "./use-day-calendar";

// The deal window is large and opens on a tap only.
const SaleEditor = dynamic(() =>
  import("@/components/features/telegram/publication-plan-calendar/publication-calendar-event-editor").then((module) => module.PublicationCalendarEventEditor));

/** Home screen of the v2 design. The classic dashboard's other blocks live in Analytics. */
export function TodayV2() {
  const ru = useOptionalI18n()?.locale === "ru";
  const queryClient = useQueryClient();
  const { workspace } = useAuth();
  const displayCurrency = useFinanceValuationCurrency();
  const calendar = useDayCalendar();
  const { now, timezone: timeZone, days } = calendar;
  const [saleId, setSaleId] = useState<string | null>(null);
  const date = new Intl.DateTimeFormat(ru ? "ru-RU" : "en-US", { weekday: "long", day: "numeric", month: "long", timeZone });
  return (
    <div className={styles.page}>
      <div className={styles.head}>
        <h1><small suppressHydrationWarning>{date.format(now)}</small>{ru ? "Сегодня" : "Today"}</h1>
        <CardActionsMenu label={ru ? "Ещё" : "More"} triggerClassName="nx-more">
          <CardMenuLink href="/analytics" label={ru ? "Аналитика" : "Analytics"} icon={<ChartNoAxesCombined size={16} />} />
          <CardMenuLink href="/settings" label={ru ? "Настройки" : "Settings"} icon={<Settings size={16} />} />
        </CardActionsMenu>
      </div>
      <TodayHero />
      <div className={styles.cols}>
        {calendar.failed ? (
          <ErrorState text={ru ? "Не удалось загрузить календарь дня" : "Could not load the day calendar"} onRetry={calendar.retry} />
        ) : calendar.loading ? (
          <Skeleton className={styles.calendarSkeleton} />
        ) : <DayBoard calendar={calendar} onOpenSale={setSaleId} />}
        <div>
          <DayTodos calendar={calendar} onOpenSale={setSaleId} />
          {!calendar.failed && !calendar.loading && <DaySchedule calendar={calendar} onOpenSale={setSaleId} />}
        </div>
      </div>
      {saleId && (
        <SaleEditor
          event={{ id: saleId, adSaleId: saleId, kind: "AD", channelId: "", scheduledAt: days[0], title: "", slotId: null }}
          onClose={() => {
            setSaleId(null);
            // The deal may have been paid, given a post or cancelled there.
            void queryClient.invalidateQueries({ queryKey: dashboardKeys.todos(workspace?.id ?? "") });
          }}
          displayCurrency={displayCurrency}
        />
      )}
    </div>
  );
}
