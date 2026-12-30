"use client";
/* eslint-disable @typescript-eslint/no-explicit-any, react-hooks/set-state-in-effect */

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FrameLabel, describedBy, framedName, useFieldScope, useFrameLabel, type FrameLabelProps } from "./field-frame";
import { overlayPortalHost } from "./overlay-portal-host";
import { useDismissiblePopover } from "@/hooks/use-dismissible-popover";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { uiCopy, type UiLocale } from "@/lib/ui-i18n";
import { useOptionalI18n } from "@/providers/i18n-provider";

function useFixedPopoverPosition(
  open: boolean,
  rootRef: React.RefObject<HTMLElement | null>,
  widthLimit: number,
  estimatedHeight: number,
) {
  const [style, setStyle] = useState<React.CSSProperties | null>(null);
  const [portalHost, setPortalHost] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const recalculate = () => {
      const root = rootRef.current;
      if (!root) return;
      setPortalHost(overlayPortalHost(root));
      const rect = root.getBoundingClientRect();
      const padding = 8;
      const gap = 4;
      const width = Math.min(widthLimit, window.innerWidth - padding * 2);
      const below = window.innerHeight - rect.bottom - gap - padding;
      const above = rect.top - gap - padding;
      const openUp = below < estimatedHeight && above > below;
      setStyle({
        position: "fixed",
        left: Math.min(
          Math.max(rect.right - width, padding),
          window.innerWidth - width - padding,
        ),
        ...(openUp
          ? { bottom: window.innerHeight - rect.top + gap }
          : { top: rect.bottom + gap }),
        width,
        maxHeight: Math.max(
          180,
          Math.min(estimatedHeight, openUp ? above : below),
        ),
      });
    };
    recalculate();
    window.addEventListener("resize", recalculate);
    window.addEventListener("scroll", recalculate, true);
    return () => {
      window.removeEventListener("resize", recalculate);
      window.removeEventListener("scroll", recalculate, true);
    };
  }, [estimatedHeight, open, rootRef, widthLimit]);
  return { style, portalHost };
}

export function DateInput({ triggerLabel, todayDate, frameLabel, ...props }: React.InputHTMLAttributes<HTMLInputElement> & FrameLabelProps & {
  /** Name of the button that opens the calendar; without it "Select <aria-label>". */
  triggerLabel?: string;
  /** Current date in the caller's timezone, when it differs from the browser's. */
  todayDate?: string;
}) {
  const i18n = useOptionalI18n();
  const locale =
    props.lang === "ru" || i18n?.locale === "ru" ? "ru-RU" : "en-GB";
  const ui = uiCopy(i18n?.locale);
  const formatLocalDate = (date: Date) => {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  };
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(
    String(props.value ?? props.defaultValue ?? ""),
  );
  const rootRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const { style: popoverStyle, portalHost } = useFixedPopoverPosition(open, rootRef, 300, 340);

  useEffect(() => {
    if (props.value !== undefined) setValue(String(props.value || ""));
  }, [props.value]);

  const initialDate = value ? new Date(`${value}T00:00:00`) : new Date();
  const [cursor, setCursor] = useState(
    new Date(initialDate.getFullYear(), initialDate.getMonth(), 1),
  );

  useDismissiblePopover({ open, onDismiss: () => setOpen(false), triggerRef: rootRef, contentRef: popoverRef });

  const commit = (next: string) => {
    setValue(next);
    if (props.onChange) {
      // Consumers read either `target` or `currentTarget`, as with a native input.
      const target = { name: props.name, value: next };
      props.onChange({ target, currentTarget: target } as any);
    }
  };

  const monthStartDay = new Date(
    cursor.getFullYear(),
    cursor.getMonth(),
    1,
  ).getDay();
  const pad = (monthStartDay + 6) % 7;
  const daysInMonth = new Date(
    cursor.getFullYear(),
    cursor.getMonth() + 1,
    0,
  ).getDate();
  const prevMonthDays = new Date(
    cursor.getFullYear(),
    cursor.getMonth(),
    0,
  ).getDate();

  const cells: Array<{ iso: string; day: number; muted: boolean }> = [];
  for (let i = 0; i < pad; i += 1) {
    const day = prevMonthDays - pad + i + 1;
    const d = new Date(cursor.getFullYear(), cursor.getMonth() - 1, day);
    cells.push({ iso: formatLocalDate(d), day, muted: true });
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    const d = new Date(cursor.getFullYear(), cursor.getMonth(), day);
    cells.push({ iso: formatLocalDate(d), day, muted: false });
  }
  while (cells.length < 42) {
    const day = cells.length - (pad + daysInMonth) + 1;
    const d = new Date(cursor.getFullYear(), cursor.getMonth() + 1, day);
    cells.push({ iso: formatLocalDate(d), day, muted: true });
  }

  const selectedIso = value || "";
  const display = selectedIso
    ? selectedIso.split("-").reverse().join(".")
    : props.placeholder || ui.selectStartDate;
  const label = useFrameLabel(frameLabel, props["aria-label"]);
  const field = useFieldScope();

  return (
    <div ref={rootRef} className="relative">
      <FrameLabel label={label} />
      <button
        type="button"
        aria-label={
          triggerLabel ?? (props["aria-label"] ? `${ui.select} ${props["aria-label"]}` : framedName(undefined, label ?? field.name, display))
        }
        aria-describedby={describedBy(props["aria-describedby"], field.errorId)}
        onClick={() => setOpen((v) => !v)}
        data-field
        className={`flex min-h-9 w-full items-center justify-between rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-left text-sm outline-none ring-blue-500 focus:ring ${props.className ?? ""}`}
      >
        <span className={selectedIso ? "text-white" : "text-neutral-400"}>
          {display}
        </span>
        <CalendarDays size={16} className="text-neutral-400" />
      </button>
      <input {...(props as any)} type="hidden" value={value} />
      {open && popoverStyle
        ? createPortal(
            <div
              ref={popoverRef}
              role="dialog"
              aria-label={ui.selectStartDate}
              style={popoverStyle}
              className="z-[220] overflow-y-auto rounded-lg border border-neutral-700 bg-neutral-900 p-3 shadow-xl"
            >
              <div className="mb-2 flex items-center justify-between">
                <button
                  type="button"
                  aria-label={i18n?.t("common.previousMonth") ?? "Previous month"}
                  className="rounded p-1 hover:bg-neutral-800"
                  onClick={() =>
                    setCursor(
                      new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1),
                    )
                  }
                >
                  <ChevronLeft size={16} />
                </button>
                <p className="text-sm font-medium">
                  {cursor.toLocaleString(locale, {
                    month: "long",
                    year: "numeric",
                  })}
                </p>
                <button
                  type="button"
                  aria-label={i18n?.t("common.nextMonth") ?? "Next month"}
                  className="rounded p-1 hover:bg-neutral-800"
                  onClick={() =>
                    setCursor(
                      new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1),
                    )
                  }
                >
                  <ChevronRight size={16} />
                </button>
              </div>
              <div className="mb-1 grid grid-cols-7 gap-1 text-center text-xs text-neutral-400">
                {(locale === "ru-RU"
                  ? ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"]
                  : ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"]
                ).map((d) => (
                  <span key={d}>{d}</span>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1">
                {cells.map((cell) => {
                  const selected = cell.iso === selectedIso;
                  const today = cell.iso === (todayDate ?? formatLocalDate(new Date()));
                  return (
                    <button
                      key={`${cell.iso}-${cell.day}`}
                      type="button"
                      onClick={() => {
                        commit(cell.iso);
                        setOpen(false);
                      }}
                      aria-label={today ? `${cell.day} (${ui.today})` : String(cell.day)}
                      className={`rounded px-1 py-1.5 text-sm ${selected ? "bg-blue-600 text-white" : today ? "bg-sky-950/60 font-semibold text-sky-200 ring-1 ring-sky-600/80 hover:bg-sky-900/60" : cell.muted ? "text-neutral-500 hover:bg-neutral-800" : "text-white hover:bg-neutral-800"}`}
                    >
                      {cell.day}
                    </button>
                  );
                })}
              </div>
              <div className="mt-2 flex justify-between text-xs">
                {!props.required && <button
                  type="button"
                  className="text-neutral-400 hover:text-white"
                  onClick={() => commit("")}
                >
                  {ui.clear}
                </button>}
                <button
                  type="button"
                  className="text-blue-300 hover:text-blue-200"
                  onClick={() => {
                    const now = new Date();
                    const iso = todayDate ?? formatLocalDate(now);
                    commit(iso);
                    setOpen(false);
                  }}
                >
                  {ui.today}
                </button>
              </div>
            </div>,
            portalHost ?? document.body,
          )
        : null}
    </div>
  );
}

type DateRangeInputProps = FrameLabelProps & {
  /** Names the field; the chosen period is read after it. */
  ariaLabel?: string;
  from?: string;
  to?: string;
  onChange: (range: { from: string; to: string }) => void;
  disabled?: boolean;
  className?: string;
  placeholder?: string;
  uiLocale?: UiLocale;
  max?: string;
};
function formatLocalDateValue(date: Date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
function formatDisplayDate(value?: string) {
  return value ? value.split("-").reverse().join(".") : "";
}
function monthCells(cursor: Date) {
  const monthStartDay = new Date(
    cursor.getFullYear(),
    cursor.getMonth(),
    1,
  ).getDay();
  const pad = (monthStartDay + 6) % 7;
  const daysInMonth = new Date(
    cursor.getFullYear(),
    cursor.getMonth() + 1,
    0,
  ).getDate();
  const prevMonthDays = new Date(
    cursor.getFullYear(),
    cursor.getMonth(),
    0,
  ).getDate();
  const cells: Array<{ iso: string; day: number; muted: boolean }> = [];

  for (let i = 0; i < pad; i += 1) {
    const day = prevMonthDays - pad + i + 1;
    const d = new Date(cursor.getFullYear(), cursor.getMonth() - 1, day);
    cells.push({ iso: formatLocalDateValue(d), day, muted: true });
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    const d = new Date(cursor.getFullYear(), cursor.getMonth(), day);
    cells.push({ iso: formatLocalDateValue(d), day, muted: false });
  }
  while (cells.length < 42) {
    const day = cells.length - (pad + daysInMonth) + 1;
    const d = new Date(cursor.getFullYear(), cursor.getMonth() + 1, day);
    cells.push({ iso: formatLocalDateValue(d), day, muted: true });
  }
  return cells;
}

export function DateRangeInput({
  from = "",
  to = "",
  onChange,
  disabled,
  className = "",
  placeholder,
  uiLocale,
  max,
  ariaLabel,
  frameLabel,
}: DateRangeInputProps) {
  const i18n = useOptionalI18n();
  const effectiveLocale = uiLocale ?? i18n?.locale;
  const ui = uiCopy(effectiveLocale);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const { style: popoverStyle, portalHost } = useFixedPopoverPosition(open, rootRef, 320, 360);
  const [cursor, setCursor] = useState(() => {
    const base = from || to;
    const date = base ? new Date(`${base}T00:00:00`) : new Date();
    return new Date(date.getFullYear(), date.getMonth(), 1);
  });
  const [selectingEnd, setSelectingEnd] = useState(Boolean(from && !to));

  useDismissiblePopover({ open, onDismiss: () => setOpen(false), triggerRef: rootRef, contentRef: popoverRef });

  const start = from && to && from > to ? to : from;
  const end = from && to && from > to ? from : to;
  const display =
    start || end
      ? start && end && start === end
        ? formatDisplayDate(start)
        : `${formatDisplayDate(start)}${end ? ` - ${formatDisplayDate(end)}` : ""}`
      : (placeholder ?? ui.selectPeriod);
  const label = useFrameLabel(frameLabel, ariaLabel);
  const field = useFieldScope();
  const cells = monthCells(cursor);

  const pick = (iso: string) => {
    if (max && iso > max) return;
    if (!selectingEnd || !from) {
      onChange({ from: iso, to: "" });
      setSelectingEnd(true);
      return;
    }
    const next = iso < from ? { from: iso, to: from } : { from, to: iso };
    onChange(next);
    setSelectingEnd(false);
    setOpen(false);
  };

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <FrameLabel label={label} />
      <button
        type="button"
        aria-label={framedName(undefined, ariaLabel ?? label ?? field.name, display)}
        aria-describedby={field.errorId}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        data-field
        className="flex w-full items-center justify-between rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-left text-sm outline-none ring-blue-500 focus:ring disabled:opacity-50"
      >
        <span className={start || end ? "text-white" : "text-neutral-400"}>
          {display}
        </span>
        <CalendarDays size={16} className="text-neutral-400" />
      </button>
      {open && popoverStyle
        ? createPortal(
            <div
              ref={popoverRef}
              role="dialog"
              aria-label={ui.selectPeriod}
              style={popoverStyle}
              className="z-[220] overflow-y-auto rounded-lg border border-neutral-700 bg-neutral-900 p-3 shadow-xl"
            >
              <div className="mb-2 flex items-center justify-between">
                <button
                  type="button"
                  aria-label={i18n?.t("common.previousMonth") ?? "Previous month"}
                  className="rounded p-1 hover:bg-neutral-800"
                  onClick={() =>
                    setCursor(
                      new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1),
                    )
                  }
                >
                  <ChevronLeft size={16} />
                </button>
                <p className="text-sm font-medium">
                  {cursor.toLocaleString(
                    effectiveLocale === "uk"
                      ? "uk-UA"
                      : effectiveLocale === "ru"
                        ? "ru-RU"
                        : "en-US",
                    {
                      month: "long",
                      year: "numeric",
                    },
                  )}
                </p>
                <button
                  type="button"
                  aria-label={i18n?.t("common.nextMonth") ?? "Next month"}
                  className="rounded p-1 hover:bg-neutral-800"
                  onClick={() =>
                    setCursor(
                      new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1),
                    )
                  }
                >
                  <ChevronRight size={16} />
                </button>
              </div>
              <div className="mb-2 text-xs text-neutral-400">
                {selectingEnd ? ui.selectEndDate : ui.selectStartDate}
              </div>
              <div className="mb-1 grid grid-cols-7 gap-1 text-center text-xs text-neutral-400">
                {ui.weekdays.map((d) => (
                  <span key={d}>{d}</span>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1">
                {cells.map((cell) => {
                  const selected = cell.iso === start || cell.iso === end;
                  const inRange = Boolean(
                    start && end && cell.iso > start && cell.iso < end,
                  );
                  const beyondMax = Boolean(max && cell.iso > max);
                  return (
                    <button
                      key={`${cell.iso}-${cell.day}`}
                      type="button"
                      disabled={beyondMax}
                      onClick={() => pick(cell.iso)}
                      className={`rounded px-1 py-1.5 text-sm disabled:cursor-not-allowed disabled:opacity-30 ${selected ? "bg-blue-600 text-white" : inRange ? "bg-blue-950 text-blue-100" : cell.muted ? "text-neutral-500 hover:bg-neutral-800" : "text-white hover:bg-neutral-800"}`}
                    >
                      {cell.day}
                    </button>
                  );
                })}
              </div>
              <div className="mt-3 flex justify-between text-xs">
                <button
                  type="button"
                  className="text-neutral-400 hover:text-white"
                  onClick={() => {
                    onChange({ from: "", to: "" });
                    setSelectingEnd(false);
                  }}
                >
                  {ui.clear}
                </button>
                <button
                  type="button"
                  className="text-blue-300 hover:text-blue-200"
                  onClick={() => {
                    const iso = formatLocalDateValue(new Date());
                    onChange({ from: iso, to: iso });
                    setSelectingEnd(false);
                    setOpen(false);
                  }}
                >
                  {ui.today}
                </button>
              </div>
            </div>,
            portalHost ?? document.body,
          )
        : null}
    </div>
  );
}
