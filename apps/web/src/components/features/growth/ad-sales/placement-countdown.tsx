"use client";

import { useEffect, useState } from "react";
import type { TelegramAdSale } from "@telegram-system/shared";
import { LifecycleCountdown } from "@/components/ui/lifecycle-countdown";
import { useDealText } from "../use-deal-text";
import { placementTimer } from "./ad-placement-lifecycle";

type Placement = Parameters<typeof placementTimer>[0];

// The moment after which the countdown text of a placement stops changing.
// The deals table animates "Publication pending", so for it that moment never
// comes while the post is unpublished.
export function countdownDeadline(
  placement: Placement,
  { animatesPending = false } = {},
) {
  // Same text long before and long after: deleted, failed or no linked post.
  const frozen =
    placementTimer(placement, 0)?.label ===
    placementTimer(placement, Number.MAX_SAFE_INTEGER)?.label;
  if (frozen) return 0;
  if (placement.publishedAt)
    return new Date(placement.plannedDeleteAt!).getTime();
  return animatesPending
    ? Number.POSITIVE_INFINITY
    : new Date(placement.scheduledAt).getTime();
}

// Ticks once a second. Call it in the leaf that shows the countdown, so that
// the table or card around it does not re-render with every second.
export function useCountdownNow(deadline: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let interval: number | undefined;
    const tick = () => {
      setNow(Date.now());
      if (Date.now() >= deadline) window.clearInterval(interval);
    };
    // A changed deadline may already be over: read the clock once regardless.
    const resync = window.setTimeout(tick, 0);
    if (Date.now() < deadline) interval = window.setInterval(tick, 1_000);
    return () => {
      window.clearTimeout(resync);
      window.clearInterval(interval);
    };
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
  const { t } = useDealText();
  const now = useCountdownNow(countdownDeadline(placement));
  const timer = placementTimer(placement, now, t);
  if (!timer) return null;
  return <LifecycleCountdown value={timer} className={className} />;
}
