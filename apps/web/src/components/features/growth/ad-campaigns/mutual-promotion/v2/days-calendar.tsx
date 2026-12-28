"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { DayBoard } from "@/components/features/operations/dashboard/v2/day-board";
import { BOARD_DAYS } from "@/components/features/operations/dashboard/v2/day-calendar-model";
import { useDayCalendar } from "@/components/features/operations/dashboard/v2/use-day-calendar";
import { Skeleton } from "@/components/ui/primitives";
import { Button, Modal } from "@/components/ui/v2/primitives";
import { useCopy, Warning } from "./wizard-parts";
import { dayLabel } from "./when-step";
import styles from "./promotion-wizard.module.css";

/** The board of "Today" to look at and to pick a day from: what already goes out and which slots are free. */
export default function DaysCalendar({ dates, onPick, onClose }: { dates: readonly string[]; onPick: (date: string) => void; onClose: () => void }) {
  const { say, locale } = useCopy();
  const [skip, setSkip] = useState(0);
  const calendar = useDayCalendar(skip);
  const { days } = calendar;
  return <Modal open stableHeight title={say("Календарь", "Calendar")} onClose={onClose} closeLabel={say("Назад", "Back")}>
    <div data-nx-wide>
      <div className="flex items-center justify-between">
        <button type="button" className={`${styles.link} disabled:opacity-40`} aria-label={say("Предыдущие дни", "Previous days")} disabled={!skip} onClick={() => setSkip(skip - BOARD_DAYS)}><ChevronLeft size={20} aria-hidden className="mx-auto" /></button>
        <b aria-live="polite">{dayLabel(days[0], locale)} – {dayLabel(days.at(-1)!, locale)}</b>
        <button type="button" className={styles.link} aria-label={say("Следующие дни", "Next days")} onClick={() => setSkip(skip + BOARD_DAYS)}><ChevronRight size={20} aria-hidden className="mx-auto" /></button>
      </div>
      {calendar.failed ? <Warning title={say("Не удалось загрузить календарь", "Could not load the calendar")} action={say("Повторить", "Retry")} onAction={calendar.retry} />
        : calendar.loading ? <Skeleton className="h-64" />
        : <DayBoard calendar={calendar} dayAction={(day, name) => <Button className="mt-3 w-full" variant={dates.includes(day) ? "secondary" : "primary"} onClick={() => onPick(day)}>
          {dates.includes(day) ? say("Убрать день", "Take the day off") : say("Выбрать день", "Pick the day")}: {name}
        </Button>} />}
    </div>
  </Modal>;
}
