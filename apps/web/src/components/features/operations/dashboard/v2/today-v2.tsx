"use client";

import { ChartNoAxesCombined, Settings } from "lucide-react";
import { CardActionsMenu, CardMenuLink } from "@/components/ui/card-actions-menu";
import { useWorkspaceTimezone } from "@/hooks/use-workspace-timezone";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { TodayHero } from "./today-hero";
import styles from "./today-v2.module.css";

/** Home screen of the v2 design. The classic dashboard's other blocks live in Analytics. */
export function TodayV2() {
  const ru = useOptionalI18n()?.locale === "ru";
  const timeZone = useWorkspaceTimezone();
  const date = new Intl.DateTimeFormat(ru ? "ru-RU" : "en-US", { weekday: "long", day: "numeric", month: "long", timeZone });
  return (
    <div className={styles.page}>
      <div className={styles.head}>
        <h1><small suppressHydrationWarning>{date.format(new Date())}</small>{ru ? "Сегодня" : "Today"}</h1>
        <CardActionsMenu label={ru ? "Ещё" : "More"} triggerClassName="nx-more">
          <CardMenuLink href="/analytics" label={ru ? "Аналитика" : "Analytics"} icon={<ChartNoAxesCombined size={16} />} />
          <CardMenuLink href="/settings" label={ru ? "Настройки" : "Settings"} icon={<Settings size={16} />} />
        </CardActionsMenu>
      </div>
      <TodayHero />
    </div>
  );
}
