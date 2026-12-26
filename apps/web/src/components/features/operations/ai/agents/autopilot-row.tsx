"use client";
import Link from "@/components/navigation/link";
import { ChevronRight } from "lucide-react";
import type { AutopilotView } from "@telegram-system/shared";
import { formatDateTime } from "@/lib/date-format";
import { StateBadge } from "./agent-card";
import { useAgentsText } from "./use-agents-text";

/** A channel that publishes by itself; its settings live on the channel page. */
export function AutopilotRow({ autopilot }: { autopilot: AutopilotView }) {
  const { t, locale } = useAgentsText();
  const time = (value: string | null, none: string) =>
    value ? formatDateTime(value, locale) : none;
  return (
    <li>
      <Link
        href={`/telegram-posts/${encodeURIComponent(autopilot.channelId)}/ai-posting`}
        className="flex items-center gap-3 px-4 py-3 hover:bg-neutral-900"
      >
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2 font-semibold text-neutral-100">
            <span className="break-words">{autopilot.title}</span>
            <StateBadge
              state={
                autopilot.running
                  ? "running"
                  : autopilot.failed
                    ? "error"
                    : "on"
              }
            />
          </span>
          <span className="text-xs text-neutral-400">
            {t("last")}: {time(autopilot.lastRunAt, t("lastNone"))} ·{" "}
            {t("next")}: {time(autopilot.nextRunAt, t("nextNone"))}
          </span>
        </span>
        <ChevronRight
          aria-hidden="true"
          className="size-4 shrink-0 text-neutral-400"
        />
      </Link>
    </li>
  );
}
