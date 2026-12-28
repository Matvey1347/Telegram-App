"use client";

import { PublicationSchedulesAction } from "../telegram/publication-schedules-action";
import { useEffect, useMemo, useState } from "react";
import {
  CalendarDays,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  TriangleAlert,
} from "lucide-react";
import type { TelegramPublicationPlanCalendarEvent } from "@telegram-system/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { CalendarScreen } from "./v2/calendar-screen";
import { AppShell } from "@/components/layout/app-shell";
import { PageTabHead } from "@/components/layout/page-tab-head";
import {
  ErrorState,
  CustomSelect,
  DateRangeInput,
  EmptyState,
  LoadingState,
  PageHeader,
} from "@/components/ui/primitives";
import { telegramPublicationSchedulesApi } from "@/lib/api";
import { telegramPublicationScheduleKeys } from "@/lib/query-keys";
import { zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import { useAuth } from "@/hooks/use-auth";
import { useWorkspaceTimezone } from "@/hooks/use-workspace-timezone";
import { useFinanceDisplay } from "@/providers/finance-display-provider";
import {
  EventMarker,
  PublicationCalendarSlotModal,
} from "./publication-calendar-slot-modal";
import { DealGroupMarker } from "./publication-calendar-deal-marker";
import { groupDealEvents } from "./publication-calendar-deal-groups";
import { PublicationCalendarEventEditor } from "./publication-calendar-event-editor";
import { PublicationCalendarVpStrips } from "./publication-calendar-vp-strip-bar";
import { layoutVpStrips, splitVpStripEvents } from "./publication-calendar-vp-strips";
import {
  CALENDAR_GRID_MIN_WIDTH_CLASS,
  calendarDateKey,
  calendarDisplayTime,
  conflictingSlotEvents,
  indexPublicationCalendarItems,
  type PublicationCalendarSlotRow,
} from "./publication-calendar-index";
import { useUiText } from "@/i18n/ui-text";

export { eventMatchesPublicationSlot } from "./publication-calendar-index";

type CalendarView = "week" | "month" | "threeWeeks";

export function isPublicationCalendarLoading(
  schedulesLoading: boolean,
  selectedScheduleId: string,
  calendarLoading: boolean,
) {
  return schedulesLoading || (Boolean(selectedScheduleId) && calendarLoading);
}

export function shouldLoadPublicationCalendar(
  schedulesLoading: boolean,
  selectedScheduleId: string,
) {
  return schedulesLoading || Boolean(selectedScheduleId);
}

const views: Array<{
  id: CalendarView;
  label: string;
  Icon: typeof CalendarRange;
}> = [
  { id: "week", label: "Week", Icon: CalendarRange },
  { id: "month", label: "Month", Icon: CalendarDays },
  { id: "threeWeeks", label: "3 weeks", Icon: CalendarDays },
];

function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}
function startOfWeek(date: Date) {
  const next = new Date(date);
  next.setDate(next.getDate() - ((next.getDay() || 7) - 1));
  next.setHours(0, 0, 0, 0);
  return next;
}
function rangeFor(view: CalendarView, cursor: Date) {
  if (view === "month")
    return {
      from: new Date(cursor.getFullYear(), cursor.getMonth(), 1),
      to: new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0, 23, 59, 59),
    };
  const from = startOfWeek(cursor);
  return { from, to: addDays(from, view === "threeWeeks" ? 20 : 6) };
}
function monthGridDays(cursor: Date) {
  return Array.from({ length: 42 }, (_, index) =>
    addDays(
      startOfWeek(new Date(cursor.getFullYear(), cursor.getMonth(), 1)),
      index,
    ),
  );
}
function calendarDayKey(value: Date) {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
}
export function shiftCalendarCursor(
  view: CalendarView,
  cursor: Date,
  direction: -1 | 1,
) {
  if (view === "month") {
    // Calendar months, not 30 days: 31 Mar - 30 days is still March.
    return new Date(cursor.getFullYear(), cursor.getMonth() + direction, 1, 12);
  }
  return addDays(cursor, direction * (view === "threeWeeks" ? 21 : 7));
}
function calendarRequestRange(
  view: CalendarView,
  cursor: Date,
  timezone: string,
) {
  const range = rangeFor(view, cursor);
  const visibleDays = view === "month" ? monthGridDays(cursor) : null;
  const from = visibleDays?.[0] ?? range.from;
  const to = visibleDays?.at(-1) ?? range.to;
  return {
    from: zonedDateTimeToUtc(
      calendarDayKey(from),
      "00:00",
      timezone,
    ).toISOString(),
    to: zonedDateTimeToUtc(
      calendarDayKey(addDays(to, 1)),
      "00:00",
      timezone,
    ).toISOString(),
  };
}
function secondaryButton(active = false) {
  return active
    ? "border-blue-500 bg-blue-600 text-white"
    : "border-neutral-700 bg-neutral-950 text-neutral-300 hover:border-neutral-500 hover:text-white";
}

function eventTone(event: TelegramPublicationPlanCalendarEvent) {
  return event.kind === "AD"
    ? "border-emerald-700/80 bg-emerald-950/30 text-emerald-50 hover:border-emerald-500"
    : "border-violet-700/80 bg-violet-950/30 text-violet-50 hover:border-violet-500";
}

export function PublicationPlanCalendarPage() {
  const v2 = useIsV2();
  return (
    <AppShell>
      {v2 ? <CalendarScreen /> : <PublicationPlanCalendar />}
    </AppShell>
  );
}

function PublicationPlanCalendar() {
  const tx = useUiText();
  const { currency: displayCurrency } = useFinanceDisplay();
  const timezone = useWorkspaceTimezone();
  const workspaceId = useAuth().workspace?.id ?? "";
  const queryClient = useQueryClient();
  const [view, setView] = useState<CalendarView>("month");
  const [cursor, setCursor] = useState(() => new Date());
  const [scheduleId, setScheduleId] = useState("");
  const [conflictEvents, setConflictEvents] = useState<
    TelegramPublicationPlanCalendarEvent[]
  >([]);
  const [editorEvent, setEditorEvent] =
    useState<TelegramPublicationPlanCalendarEvent | null>(null);
  const schedulesQuery = useQuery({
    queryKey: telegramPublicationScheduleKeys.lists(timezone),
    queryFn: telegramPublicationSchedulesApi.list,
    staleTime: 5 * 60 * 1000,
  });
  const defaultScheduleId = useMemo(() => {
    const schedule = [...(schedulesQuery.data ?? [])].sort(
      (left, right) =>
        Number(right.isDefault) - Number(left.isDefault) ||
        right.assignedChannelsCount - left.assignedChannelsCount,
    )[0];
    return schedule?.id ?? "";
  }, [schedulesQuery.data]);
  const explicitScheduleId = schedulesQuery.data?.some(
    (schedule) => schedule.id === scheduleId,
  )
    ? scheduleId
    : undefined;
  const selectedScheduleId = explicitScheduleId || defaultScheduleId;
  const calendarRequestScheduleId = explicitScheduleId || "__default__";
  const range = useMemo(() => rangeFor(view, cursor), [cursor, view]);
  const requestRange = useMemo(
    () => calendarRequestRange(view, cursor, timezone),
    [cursor, timezone, view],
  );
  const calendarParams = displayCurrency
    ? { ...requestRange, displayCurrency }
    : requestRange;
  const calendarQuery = useQuery({
    queryKey: telegramPublicationScheduleKeys.calendar(
      calendarRequestScheduleId,
      calendarParams,
      workspaceId,
    ),
    queryFn: () =>
      telegramPublicationSchedulesApi.calendar(
        explicitScheduleId,
        calendarParams,
      ),
    // Resolve the default schedule on the server while the selector list loads,
    // avoiding a list → calendar request waterfall on a cold visit.
    enabled: shouldLoadPublicationCalendar(
      schedulesQuery.isLoading,
      selectedScheduleId,
    ),
    // Calendar responses are persisted. Reuse them for a few minutes on
    // revisit, then refresh quietly in the background.
    staleTime: 5 * 60 * 1000,
    // A different range must never display the previous range's events.
    placeholderData: () => undefined,
  });
  // Warm the previous and next period once the visible one is on screen, so
  // paging renders from cache. Same key and fetcher as the visible query;
  // fresh entries are not requested again.
  const calendarLoaded = calendarQuery.isSuccess;
  useEffect(() => {
    if (!calendarLoaded) return;
    // Low priority: only after the visible period is rendered and the browser
    // is idle, so a cold open never competes with its own request.
    const run = () => {
      for (const direction of [1, -1] as const) {
        const neighbour = calendarRequestRange(
          view,
          shiftCalendarCursor(view, cursor, direction),
          timezone,
        );
        const params = displayCurrency
          ? { ...neighbour, displayCurrency }
          : neighbour;
        void queryClient.prefetchQuery({
          queryKey: telegramPublicationScheduleKeys.calendar(
            calendarRequestScheduleId,
            params,
            workspaceId,
          ),
          queryFn: () =>
            telegramPublicationSchedulesApi.calendar(
              explicitScheduleId,
              params,
            ),
          staleTime: 5 * 60 * 1000,
        });
      }
    };
    const timer = setTimeout(run, 1_500);
    return () => clearTimeout(timer);
  }, [
    calendarLoaded,
    calendarRequestScheduleId,
    cursor,
    displayCurrency,
    explicitScheduleId,
    queryClient,
    timezone,
    view,
    workspaceId,
  ]);
  // Manual refresh drops cached ranges so the loader shows and data is
  // re-read from the server rather than served stale.
  const refresh = () => {
    void queryClient.resetQueries({
      queryKey: telegramPublicationScheduleKeys.calendarRoot(),
    });
  };
  const selected = schedulesQuery.data?.find(
    (schedule) => schedule.id === selectedScheduleId,
  );
  // The default plan is derived from the schedules response, so `scheduleId`
  // remains empty on the first render of its calendar query. Use the resolved
  // ID here; otherwise the UI briefly renders neither its loader nor slots.
  const calendarLoading = isPublicationCalendarLoading(
    schedulesQuery.isLoading,
    selectedScheduleId,
    calendarQuery.isLoading,
  );
  const days = useMemo(
    () =>
      view === "month"
        ? monthGridDays(cursor)
        : Array.from({ length: view === "threeWeeks" ? 21 : 7 }, (_, index) =>
            addDays(range.from, index),
          ),
    [cursor, range.from, view],
  );
  const slotRows = useMemo(() => {
    const rows = new Map<string, PublicationCalendarSlotRow>();
    for (const occurrence of Object.values(
      calendarQuery.data?.occurrencesByChannel ?? {},
    ).flat()) {
      if (occurrence.kind !== "AD") continue;
      rows.set(`${occurrence.slotId}:${occurrence.scheduledAt}`, {
        slotId: occurrence.slotId,
        scheduledAt: occurrence.scheduledAt,
        title: occurrence.title,
        time: occurrence.time,
      });
    }
    return [...rows.values()];
  }, [calendarQuery.data?.occurrencesByChannel]);
  // Week view: a multi-day VP is one stretched strip above the grid instead of
  // a tile per day. Other views keep the per-day tiles.
  const { stripEvents, tileEvents } = useMemo(() => {
    const events = calendarQuery.data?.events ?? [];
    return view === "week"
      ? splitVpStripEvents(events)
      : { stripEvents: [], tileEvents: events };
  }, [calendarQuery.data?.events, view]);
  const vpStrips = useMemo(
    () =>
      view === "week"
        ? layoutVpStrips(stripEvents, days.map(calendarDayKey), timezone)
        : [],
    [days, stripEvents, timezone, view],
  );
  const indexedCalendar = useMemo(
    () => indexPublicationCalendarItems(slotRows, tileEvents, timezone),
    [slotRows, tileEvents, timezone],
  );
  const openEvent = (event: TelegramPublicationPlanCalendarEvent) => {
    setConflictEvents([]);
    setEditorEvent(event);
  };
  const shift = (direction: -1 | 1) =>
    setCursor((current) => shiftCalendarCursor(view, current, direction));
  const today = calendarDateKey(new Date().toISOString(), timezone);

  return (
    <>
      <PageTabHead title={tx("Publication calendar")} emoji="🗓️" color="#2563eb" />
      <PageHeader
        title={tx("Publication calendar")}
        action={<PublicationSchedulesAction />}
        subtitle={tx("See advertising and VP occupancy in the selected publication plan.")}
      />
      <section className="mb-5 overflow-hidden rounded-[18px] border border-neutral-800 bg-[#111111]">
        <div className="flex flex-col gap-3 p-4 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            {views.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setView(id)}
                className={`inline-flex h-10 items-center gap-2 rounded-xl border px-3 text-sm transition ${secondaryButton(view === id)}`}
              >
                <Icon size={15} /> {tx(label)}
              </button>
            ))}
            <div className="min-w-64">
              <CustomSelect
                value={selectedScheduleId}
                onChange={setScheduleId}
                placeholder={tx("Choose publication plan")}
                options={(schedulesQuery.data ?? []).map((schedule) => ({
                  value: schedule.id,
                  label: schedule.name,
                  iconPresentation: schedule.iconPresentation ?? undefined,
                  iconFallback: "🗓️",
                }))}
              />
            </div>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label={tx("Refresh calendar")}
                onClick={refresh}
                className={`inline-flex h-10 w-10 items-center justify-center rounded-xl border ${secondaryButton()}`}
              >
                <RefreshCw size={16} />
              </button>
              <button
                type="button"
                aria-label={tx("Previous calendar period")}
                onClick={() => shift(-1)}
                className={`inline-flex h-10 w-10 items-center justify-center rounded-xl border ${secondaryButton()}`}
              >
                <ChevronLeft size={16} />
              </button>
              <button
                type="button"
                onClick={() => setCursor(new Date())}
                className={`inline-flex h-10 items-center rounded-xl border px-4 text-sm font-medium ${secondaryButton()}`}
              >
                {tx("Today")}
              </button>
              <button
                type="button"
                aria-label={tx("Next calendar period")}
                onClick={() => shift(1)}
                className={`inline-flex h-10 w-10 items-center justify-center rounded-xl border ${secondaryButton()}`}
              >
                <ChevronRight size={16} />
              </button>
            </div>
            <DateRangeInput
              from={calendarDayKey(days[0] ?? range.from)}
              to={calendarDayKey(days.at(-1) ?? range.to)}
              onChange={({ from }) => {
                if (from) setCursor(new Date(`${from}T12:00:00`));
              }}
              className="w-full sm:w-[320px]"
            />
          </div>
        </div>
      </section>
      {calendarLoading ? (
        <LoadingState text={tx("Loading publication occupancy…")} />
      ) : null}
      {!schedulesQuery.isLoading && !schedulesQuery.data?.length ? (
        <EmptyState text={tx("No publication plans yet. Create and assign a publication plan to see its occupancy calendar.")} />
      ) : null}
      {calendarQuery.isError ? (
        <ErrorState
          text={tx("Could not load plan occupancy.")}
          onRetry={() => void calendarQuery.refetch()}
        />
      ) : null}
      {selected && !calendarLoading ? (
        <section className="rounded-[22px] border border-neutral-800 bg-[#171717]">
          <div className="overflow-x-auto rounded-xl border border-slate-800/80">
            <div className={CALENDAR_GRID_MIN_WIDTH_CLASS}>
              <div className="grid grid-cols-7 border-b border-slate-800/80 bg-[#09111e]">
                {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(
                  (label) => (
                    <div
                      key={label}
                      className="border-r border-slate-800/80 px-3 py-2 text-center text-xs font-medium text-neutral-400 last:border-r-0"
                    >
                      {tx(label)}
                    </div>
                  ),
                )}
              </div>
              <PublicationCalendarVpStrips
                strips={vpStrips}
                onOpen={(events) =>
                  events.length === 1 ? openEvent(events[0]) : setConflictEvents(events)
                }
              />
              <div className="grid grid-cols-7">
                {days.map((day) => {
                  const dayKey = calendarDayKey(day);
                  const dayItems = indexedCalendar.get(dayKey);
                  const outsideMonth =
                    view === "month" && day.getMonth() !== cursor.getMonth();
                  const rows = dayItems?.slots ?? [];
                  const outside = dayItems?.outsideEvents ?? [];
                  const vpByTime = new Map<
                    string,
                    TelegramPublicationPlanCalendarEvent[]
                  >();
                  for (const event of [
                    ...outside,
                    ...(dayItems?.eventsBySlot.values() ?? []),
                  ].flat()) {
                    if (event.kind !== "VP") continue;
                    const time = `${event.channelId}:${Math.floor(Date.parse(event.scheduledAt) / 60_000)}`;
                    const simultaneous = vpByTime.get(time) ?? [];
                    simultaneous.push(event);
                    vpByTime.set(time, simultaneous);
                  }
                  const vpConflicts = [...vpByTime.values()]
                    .filter(
                      (events) =>
                        new Set(
                          events.map(
                            ({ crossPromotionPlanId, id }) =>
                              crossPromotionPlanId ?? id,
                          ),
                        ).size > 1,
                    )
                    .flat();
                  return (
                    <div
                      key={day.toISOString()}
                      className={`min-h-[118px] border-b border-r border-slate-900/70 p-1.5 ${outsideMonth ? "bg-black/20" : "bg-[#111111]"}`}
                    >
                      <div className="mb-1 flex items-center gap-1.5">
                        <span className="text-sm font-semibold text-white">
                          {day.getDate()}
                        </span>
                        {vpConflicts.length ? (
                          <button
                            type="button"
                            onClick={() => setConflictEvents(vpConflicts)}
                            className="flex items-center gap-1 rounded border border-rose-700 bg-rose-950/30 px-1 text-[9px] text-rose-100"
                          >
                            <TriangleAlert size={11} aria-hidden="true" /> {tx("VP conflict")}
                          </button>
                        ) : null}
                        {dayKey === today ? (
                          <span className="rounded-full bg-blue-600 px-1.5 py-0.5 text-[9px] font-semibold text-white">
                            {tx("Today")}
                          </span>
                        ) : null}
                      </div>
                      <div className="space-y-1">
                        {[
                          ...rows.flatMap((slot) => {
                            const events =
                              dayItems?.eventsBySlot.get(
                                `${slot.slotId}:${slot.scheduledAt}`,
                              ) ?? [];
                            return [
                              {
                                type: "slot" as const,
                                scheduledAt: slot.scheduledAt,
                                slot,
                                events,
                              },
                            ];
                          }),
                          ...groupDealEvents(outside).map((group) => ({
                            type: "outside" as const,
                            scheduledAt: group[0].scheduledAt,
                            group,
                          })),
                        ]
                          .sort((left, right) =>
                            left.scheduledAt.localeCompare(right.scheduledAt),
                          )
                          .map((entry) => {
                            if (entry.type === "outside") {
                              const { group } = entry;
                              const event = group[0];
                              return (
                                <button
                                  key={event.id}
                                  type="button"
                                  onClick={() => {
                                    if (group.length > 1)
                                      setConflictEvents(group);
                                    else openEvent(event);
                                  }}
                                  className={`grid w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-x-1.5 gap-y-0.5 rounded-md border border-dashed px-1.5 py-1 text-left text-[10px] font-medium ${vpConflicts.includes(event) ? "border-rose-700 bg-rose-950/30 text-rose-100" : eventTone(event)}`}
                                >
                                  <span className="shrink-0">
                                    {calendarDisplayTime(
                                      event.scheduledAt,
                                      timezone,
                                    )}
                                  </span>
                                  <span className="min-w-0 flex-1 truncate">
                                    {event.title}
                                  </span>
                                  <span className="col-span-2">
                                    <DealGroupMarker group={group} />
                                  </span>
                                </button>
                              );
                            }
                            const { slot, events } = entry;
                            const slotDeals = groupDealEvents(events);
                            if (slotDeals.length > 1) {
                              const slotConflicts = new Set(
                                conflictingSlotEvents(events).map(
                                  ({ id }) => id,
                                ),
                              );
                              return slotDeals.map((group) => {
                                const event = group[0];
                                const sameChannel = group.some(({ id }) =>
                                  slotConflicts.has(id),
                                );
                                return (
                                  <button
                                    key={`${slot.slotId}:${slot.scheduledAt}:${event.id}`}
                                    type="button"
                                    onClick={() => {
                                      if (sameChannel)
                                        setConflictEvents(events);
                                      else if (group.length > 1)
                                        setConflictEvents(group);
                                      else openEvent(event);
                                    }}
                                    className={`grid w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-x-1.5 gap-y-0.5 rounded-md border px-1.5 py-1 text-left text-[10px] font-medium ${sameChannel ? "border-rose-700 bg-rose-950/30 text-rose-100" : eventTone(event)}`}
                                  >
                                    <span className="shrink-0">
                                      {slot.time}
                                    </span>
                                    <span className="min-w-0 flex-1 truncate">
                                      {event.title}
                                    </span>
                                    <span className="col-span-2 flex min-w-0 items-center gap-1">
                                      <DealGroupMarker group={group} />
                                      {sameChannel ? (
                                        <TriangleAlert
                                          className="shrink-0"
                                          size={11}
                                        />
                                      ) : null}
                                    </span>
                                  </button>
                                );
                              });
                            }
                            const conflicting = conflictingSlotEvents(events);
                            const conflict = conflicting.length > 0;
                            const dealGroups = groupDealEvents(events);
                            const singleDeal =
                              dealGroups.length === 1 && !conflict
                                ? dealGroups[0]
                                : null;
                            return (
                              <button
                                key={`${slot.slotId}:${slot.scheduledAt}`}
                                type="button"
                                disabled={!events.length}
                                onClick={() => {
                                  if (events.length > 1)
                                    setConflictEvents(events);
                                  else if (events[0]) openEvent(events[0]);
                                }}
                                className={`grid w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-x-1.5 gap-y-0.5 rounded-md border px-1.5 py-1 text-left text-[10px] font-medium ${conflict ? "border-rose-700 bg-rose-950/30 text-rose-100" : events.length ? eventTone(events[0]) : "border-neutral-800 bg-neutral-950/70 text-neutral-400"}`}
                              >
                                <span className="shrink-0">{slot.time}</span>
                                <span className="min-w-0 flex-1 truncate">
                                  {events.length === 1 || singleDeal
                                    ? events[0].title
                                    : tx("Ad slot")}
                                </span>
                                {events.length ? (
                                  <span className="col-span-2 flex min-w-0 items-center gap-1">
                                    {singleDeal ? (
                                      <DealGroupMarker group={singleDeal} />
                                    ) : (
                                      <EventMarker
                                        event={events[0]}
                                        showDealAmount={events.length === 1}
                                      />
                                    )}
                                    {conflict ? (
                                      <TriangleAlert
                                        className="shrink-0"
                                        size={11}
                                      />
                                    ) : null}
                                  </span>
                                ) : null}
                              </button>
                            );
                          })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>
      ) : null}
      <PublicationCalendarSlotModal
        events={conflictEvents}
        timezone={timezone}
        onClose={() => setConflictEvents([])}
        onOpenEvent={openEvent}
      />
      <PublicationCalendarEventEditor
        event={editorEvent}
        onClose={() => setEditorEvent(null)}
        displayCurrency={displayCurrency}
      />
    </>
  );
}
