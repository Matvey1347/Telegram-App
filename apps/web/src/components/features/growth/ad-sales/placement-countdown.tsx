"use client";

import { useEffect, useState } from "react";
import type { TelegramAdSale } from "@telegram-system/shared";
import { LifecycleCountdown } from "@/components/ui/lifecycle-countdown";
import { placementTimer } from "./ad-placement-lifecycle";

type Placement = Pick<
  TelegramAdSale["placements"][number],
  "scheduledAt" | "publishedAt" | "plannedDeleteAt" | "deletedAt"
>;

// The last moment at which the countdown text of a placement can still change.
export function countdownDeadline(placement: Placement) {
  if (!placement.publishedAt) return Number.POSITIVE_INFINITY;
  const confirmation = new Date(placement.publishedAt).getTime() + 3_000;
  const deletion =
    placement.plannedDeleteAt && !placement.deletedAt
      ? new Date(placement.plannedDeleteAt).getTime()
      : 0;
  return Math.max(confirmation, deletion);
}

// Ticks once a second. Call it in the leaf that shows the countdown, so that
// the table or card around it does not re-render with every second.
export function useCountdownNow(deadline: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (Date.now() >= deadline) return;
    const timer = window.setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= deadline) window.clearInterval(timer);
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [deadline]);
  return now;
}

export function PlacementCountdown({
  placement,
  className,
}: {
  placement: TelegramAdSale["placements"][number];
  className?: string;
}) {
  const now = useCountdownNow(countdownDeadline(placement));
  const timer = placementTimer(placement, now);
  if (!timer) return null;
  return <LifecycleCountdown value={timer} className={className} />;
}
