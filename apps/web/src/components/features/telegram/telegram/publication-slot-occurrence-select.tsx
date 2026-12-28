"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { telegramPublicationSchedulesApi } from "@/lib/api";
import { telegramPublicationScheduleKeys } from "@/lib/query-keys";
import { DateInput, FormField, TimeInput } from "@/components/ui/primitives";
import {
  channelLocalDateKey,
  channelLocalTime,
  zonedDateTimeToUtc,
} from "@/lib/features/growth/telegram-ad-sales";
import { useI18n } from "@/providers/i18n-provider";
import type { TelegramPublicationSlotOccurrence } from "@telegram-system/shared";
import { AdTopNotice } from "./ad-top-notice";

const occurrenceDateKey = (scheduledAt: string, timezone: string) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(scheduledAt));
  const part = (type: string) =>
    parts.find((item) => item.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
};

export function isSelectedPublicationSlotOccurrence(
  occurrence: TelegramPublicationSlotOccurrence,
  selectedSlotId: string | null,
  selectedInstant: string | null,
  selectedDate: string,
) {
  if (!selectedInstant) return false;
  if (new Date(occurrence.scheduledAt).getTime() === new Date(selectedInstant).getTime()) {
    return !selectedSlotId || occurrence.slotId === selectedSlotId;
  }

  // Slot occurrences use their canonical UTC instant. A manually chosen
  // schedule time uses the local channel datetime, so those instants differ
  // by one hour after a DST change even when the entered local time matches
  // a slot. `selectedSlotId` is absent for a manually entered time.
  return (
    (!selectedSlotId || selectedSlotId === occurrence.slotId) &&
    occurrenceDateKey(selectedInstant, occurrence.timezone) === selectedDate &&
    channelLocalTime(new Date(selectedInstant), occurrence.timezone) ===
      occurrence.time
  );
}

type PublicationSlotOccurrenceSelectProps = {
  channelId: string;
  value: string | null;
  scheduledAt?: string | null;
  /** The channel's scheduling timezone, not the browser's timezone. */
  timezone?: string;
  disabled?: boolean;
  onChange: (value: { slotId: string | null; scheduledAt: string }) => void;
};

export function PublicationSlotOccurrenceSelect(
  props: PublicationSlotOccurrenceSelectProps,
) {
  // A slot occurrence is already an exact instant. Remounting after its
  // `scheduledAt` reaches the parent made the child rebuild the clock value in
  // the browser timezone, which shifted channels whose schedule timezone is
  // different. Keep the slot's supplied display time in state instead.
  return <PublicationSlotOccurrenceSelectState {...props} />;
}

function PublicationSlotOccurrenceSelectState({
  channelId,
  value,
  scheduledAt,
  timezone,
  disabled = false,
  onChange,
}: PublicationSlotOccurrenceSelectProps) {
  const { t } = useI18n();
  const scheduleTimezone =
    timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const initial = scheduledAt ? new Date(scheduledAt) : new Date();
  const [selectedDate, setSelectedDate] = useState(() =>
    channelLocalDateKey(initial, scheduleTimezone),
  );
  const [publicationTime, setPublicationTime] = useState(() =>
    scheduledAt ? channelLocalTime(initial, scheduleTimezone) : "",
  );
  const applyPublicationTime = (time: string) => {
    setPublicationTime(time);
    if (!time) return;
    onChange({
      slotId: null,
      scheduledAt: zonedDateTimeToUtc(
        selectedDate,
        time,
        scheduleTimezone,
      ).toISOString(),
    });
  };

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
        <FormField label={t("telegram.posts.schedules.chooseSlot")} required>
          <DateInput
            value={selectedDate}
            min={channelLocalDateKey(new Date(), scheduleTimezone)}
            disabled={disabled}
            onChange={(event) => {
              setSelectedDate(event.target.value);
              setPublicationTime("");
            }}
          />
        </FormField>
        <FormField label={t("telegram.posts.schedules.time")}>
          <TimeInput
            disabled={disabled}
            value={publicationTime}
            placeholder={t("dealCard.placement.timePlaceholder")}
            onChange={(event) => applyPublicationTime(event.target.value)}
          />
        </FormField>
      </div>
      <p className="text-xs text-neutral-500">
        {t("telegram.posts.schedules.timeHint")}
      </p>
      <PublicationSlotOptions
        channelId={channelId}
        selectedDate={selectedDate}
        value={value}
        scheduledAt={scheduledAt}
        disabled={disabled}
        onChange={(next) => {
          setPublicationTime(next.time);
          onChange(next);
        }}
      />
      {scheduledAt && Number.isFinite(Date.parse(scheduledAt)) ? (
        <AdTopNotice channelId={channelId} at={scheduledAt} zone={scheduleTimezone} />
      ) : null}
    </div>
  );
}

export function PublicationSlotOptions({
  channelId,
  selectedDate,
  value,
  scheduledAt,
  disabled = false,
  onChange,
}: {
  channelId: string;
  selectedDate: string;
  value: string | null;
  scheduledAt?: string | null;
  disabled?: boolean;
  onChange: (value: {
    slotId: string;
    scheduledAt: string;
    time: string;
  }) => void;
}) {
  const { t } = useI18n();
  const [range] = useState(() => {
    const from = new Date();
    from.setHours(0, 0, 0, 0);
    return {
      from: from.toISOString(),
      to: new Date(from.getTime() + 62 * 86400000).toISOString(),
    };
  });
  const occurrences = useQuery({
    queryKey: telegramPublicationScheduleKeys.occurrences(channelId, range),
    queryFn: () =>
      telegramPublicationSchedulesApi.occurrences(channelId, range),
    enabled: !disabled,
  });
  const dayOccurrences = useMemo(
    () =>
      (occurrences.data ?? []).filter(
        (item) =>
          occurrenceDateKey(item.scheduledAt, item.timezone) === selectedDate,
      ),
    [occurrences.data, selectedDate],
  );
  const separatorIndex = value?.indexOf(":") ?? -1;
  const selectedSlotId =
    separatorIndex > 0 ? value!.slice(0, separatorIndex) : null;
  const selectedValueTime =
    separatorIndex > 0 ? value!.slice(separatorIndex + 1) : null;
  const selectedInstant = scheduledAt ?? selectedValueTime;
  const selectedValue =
    dayOccurrences
      .filter(
        (item) =>
          isSelectedPublicationSlotOccurrence(
            item,
            selectedSlotId,
            selectedInstant,
            selectedDate,
          ),
      )
      .map((item) => `${item.slotId}:${item.scheduledAt}`)[0] ?? null;

  if (occurrences.isLoading) {
    return (
      <p className="text-sm text-neutral-400">
        {t("telegram.posts.schedules.loadingOccurrences")}
      </p>
    );
  }
  if (occurrences.isError) {
    return (
      <p className="text-sm text-rose-300">
        {t("telegram.posts.schedules.occurrencesError")}
      </p>
    );
  }
  return (
    <div className="flex flex-wrap gap-2">
      {dayOccurrences.map((item) => {
        const key = `${item.slotId}:${item.scheduledAt}`;
        const isSelected = key === selectedValue;
        const isAvailable = item.state === "AVAILABLE";
        const optionDisabled = disabled || (!isAvailable && !isSelected);
        const kindLabel =
          item.kind === "AD"
            ? `📣 ${t("telegram.posts.schedules.kind.AD")}`
            : `📝 ${t("telegram.posts.schedules.kind.CONTENT")}`;
        const stateLabel =
          item.state === "OCCUPIED"
            ? `${t("telegram.posts.schedules.occupied")}${item.postTitle ? `: ${item.postTitle}` : ""}`
            : item.state === "PAST"
              ? t("telegram.posts.schedules.past")
              : t("telegram.posts.schedules.available");
        const optionalLabel = item.kind === "CONTENT" && item.isOptional ? t("telegram.posts.schedules.optionalHint") : null;
        const accessibleLabel = `${item.time} · ${kindLabel} · ${item.title} · ${stateLabel}${optionalLabel ? ` · ${optionalLabel}` : ""}`;
        return (
          <button
            type="button"
            key={key}
            disabled={optionDisabled}
            aria-pressed={isSelected}
            aria-label={accessibleLabel}
            title={accessibleLabel}
            onClick={() =>
              onChange({
                slotId: item.slotId,
                scheduledAt: item.scheduledAt,
                time: item.time,
              })
            }
            className={`inline-flex min-h-8 items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition ${isSelected ? "border-blue-500 bg-blue-950/70 text-white ring-1 ring-blue-500/60" : item.state === "AVAILABLE" ? "border-neutral-600 bg-neutral-900 text-neutral-200 hover:border-blue-700 hover:bg-blue-950/30 hover:text-white" : item.state === "OCCUPIED" ? "cursor-not-allowed border-amber-900/70 bg-amber-950/20 text-amber-400/70" : "cursor-not-allowed border-neutral-900 bg-neutral-950/50 text-neutral-600 line-through"}`}
          >
            <span>{item.time}</span>
            <span aria-hidden="true">·</span>
            <span aria-hidden="true">{item.kind === "AD" ? "📣" : "📝"}</span>
            {optionalLabel ? <span>{t("telegram.posts.schedules.optional")}</span> : null}
            {!isSelected && item.state === "OCCUPIED" ? (
              <span aria-hidden="true">🔒</span>
            ) : null}
            {!isSelected && item.state === "PAST" ? (
              <span aria-hidden="true">⌛</span>
            ) : null}
          </button>
        );
      })}
      {!dayOccurrences.length ? (
        <p className="text-sm text-neutral-500">
          {t("telegram.posts.schedules.noSlotsForDate")}
        </p>
      ) : null}
    </div>
  );
}
