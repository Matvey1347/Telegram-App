"use client";

import { useEffect, useState } from "react";
import { CircleCheck, CircleX, Info, LoaderCircle, X } from "lucide-react";
import { createPortal } from "react-dom";
import { uiCopy } from "@/lib/ui-i18n";
import { useOptionalI18n } from "@/providers/i18n-provider";

export type ToastItem = {
  id: number | string;
  message: string;
  title?: string;
  tone?: "success" | "error" | "info" | "loading";
  iconEmoji?: string;
  iconUrl?: string;
  progress?: { current: number; total: number };
  progressSummary?: { successful: number; failed: number };
  cancelable?: boolean;
  details?: string;
};

/**
 * Compact result alerts: one small row (two lines at most), no progress bar.
 * On phones the stack sits above the bottom navigation and respects safe areas.
 */
export const TOAST_HOST_CLASS =
  "fixed left-[max(0.75rem,env(safe-area-inset-left))] right-[max(0.75rem,env(safe-area-inset-right))] bottom-[calc(5rem+env(safe-area-inset-bottom))] z-[200] flex flex-col gap-1.5 pointer-events-none max-w-sm lg:inset-x-auto lg:bottom-4 lg:right-4 lg:top-auto lg:w-full lg:max-w-sm";

export function ToastStack({
  items,
  onClose,
}: {
  items: ToastItem[];
  onClose: (id: number | string) => void;
}) {
  const i18n = useOptionalI18n();
  const t = i18n?.t;
  const ui = uiCopy(i18n?.locale);
  const [host, setHost] = useState<HTMLElement | null>(null);

  useEffect(() => {
    let element = document.getElementById("app-notification-stack");
    if (!element) {
      element = document.createElement("div");
      element.id = "app-notification-stack";
      document.body.appendChild(element);
    }
    element.className = TOAST_HOST_CLASS;
    setHost(element);
  }, []);

  if (!host) return null;

  return createPortal(
    <>
      {items.map((item) => {
        const tone = item.tone || "info";
        const styles = {
          success: { card: "border-emerald-700/60 bg-emerald-950/95", icon: "text-emerald-300" },
          error: { card: "border-red-700/60 bg-red-950/95", icon: "text-red-300" },
          info: { card: "border-blue-700/60 bg-neutral-950/95", icon: "text-blue-300" },
          loading: { card: "border-blue-600/60 bg-neutral-950/95", icon: "text-blue-300" },
        }[tone];
        const StatusIcon =
          tone === "success"
            ? CircleCheck
            : tone === "error"
              ? CircleX
              : tone === "loading"
                ? LoaderCircle
                : Info;
        const closeLabel = item.cancelable
          ? (t?.("common.stopOperation") ?? "Stop operation")
          : (t?.("common.closeNotification") ?? "Close notification");
        return (
          <div
            key={item.id}
            role={tone === "error" ? "alert" : "status"}
            className={`pointer-events-auto flex items-center gap-2 overflow-hidden rounded-lg border px-2.5 py-2 text-neutral-100 shadow-lg backdrop-blur-md [animation:notification-in_180ms_ease-out] ${styles.card}`}
          >
            {item.iconUrl ? (
              <img src={item.iconUrl} alt="" className="h-5 w-5 shrink-0 rounded object-cover" />
            ) : item.iconEmoji ? (
              <span className="shrink-0 text-base leading-none">{item.iconEmoji}</span>
            ) : (
              <StatusIcon
                size={16}
                aria-hidden="true"
                className={`shrink-0 ${styles.icon} ${tone === "loading" ? "animate-spin" : ""}`}
              />
            )}
            <div className="min-w-0 flex-1 text-[13px] leading-[18px]">
              {item.title ? (
                <p className="truncate font-medium text-white">{item.title}</p>
              ) : null}
              <p
                className={`line-clamp-2 whitespace-pre-line ${item.title ? "text-neutral-300" : "text-neutral-100"}`}
              >
                {item.message}
              </p>
              {item.progressSummary ? (
                <p className="flex gap-2 text-[11px] font-medium tabular-nums">
                  <span className="text-emerald-300">{item.progressSummary.successful} {ui.successful}</span>
                  <span className="text-rose-300">{item.progressSummary.failed} {ui.failed}</span>
                </p>
              ) : null}
              {item.details ? (
                <p className="line-clamp-1 text-[11px] text-neutral-400">{item.details}</p>
              ) : null}
            </div>
            {tone === "loading" && item.progress ? (
              <span className="shrink-0 text-[11px] tabular-nums text-neutral-400">
                {item.progress.current}/{item.progress.total}
              </span>
            ) : null}
            {tone !== "loading" || item.cancelable ? (
              <button
                type="button"
                aria-label={closeLabel}
                title={item.cancelable ? closeLabel : undefined}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-neutral-400 hover:bg-white/10 hover:text-white"
                onClick={() => onClose(item.id)}
              >
                <X size={14} />
              </button>
            ) : null}
          </div>
        );
      })}
    </>,
    host,
  );
}
