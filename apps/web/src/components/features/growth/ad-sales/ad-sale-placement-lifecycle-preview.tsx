"use client";

import { useEffect, useRef, useState } from "react";
import type { TelegramAdSaleListItem } from "@telegram-system/shared";
import { Hourglass, Timer, Trash2 } from "lucide-react";
import type { TelegramChannel } from "@/lib/api";
import { formatDateTime } from "@/lib/date-format";
import { TelegramChannelAvatarList } from "@/components/features/telegram/telegram/telegram-channel-avatar-list";
import {
  hasLinkedPlacementPost,
  placementFormatLabel,
  placementTimer,
} from "./ad-placement-lifecycle";
import { countdownDeadline, useCountdownNow } from "./placement-countdown";
import { useUiText, type UiText } from "@/i18n/ui-text";
import { useDealText, type DealText } from "../use-deal-text";

type Placement = TelegramAdSaleListItem["placements"][number];

const PUBLISHED_CONFIRMATION_MS = 3_000;

function groupedByWindow(placements: Placement[]) {
  return [
    ...placements
      .reduce((groups, placement) => {
        const key = String(new Date(placement.scheduledAt).getTime());
        const group = groups.get(key) ?? [];
        group.push(placement);
        groups.set(key, group);
        return groups;
      }, new Map<string, Placement[]>())
      .values(),
  ];
}

function lifecycleLabel(placements: Placement[], tx: UiText, locale?: string) {
  // Same zone as the deal modal slots (placement.timezone), not the browser's.
  const timezone = placements[0]?.timezone;
  const format = (ms: number) =>
    formatDateTime(new Date(ms).toISOString(), locale, timezone);
  const published = placements
    .map((item) => item.publishedAt)
    .filter((value): value is string => Boolean(value))
    .map((value) => new Date(value).getTime())
    .sort((left, right) => left - right);
  if (published.length === placements.length) {
    const first = format(published[0]);
    const last = format(published.at(-1)!);
    return first === last
      ? tx("Published {time}", { time: first })
      : tx("Published {time}", { time: `${first} → ${last}` });
  }
  const dates = placements
    .map((item) => new Date(item.scheduledAt).getTime())
    .sort((left, right) => left - right);
  const first = format(dates[0]);
  const last = format(dates.at(-1)!);
  const scheduled =
    tx("Scheduled {time}", { time: first === last ? first : `${first} → ${last}` });
  return published.length
    ? `${tx("{done}/{all} published", { done: published.length, all: placements.length })} · ${scheduled}`
    : scheduled;
}

function formatsLabel(placements: Placement[], t: DealText) {
  return [
    ...new Set(placements.map((placement) => placementFormatLabel(placement, t)).filter(Boolean)),
  ].join(", ");
}

function ChannelPreview({
  placements,
  channelsById,
}: {
  placements: Placement[];
  channelsById: Map<string, TelegramChannel>;
}) {
  const tx = useUiText();
  const channels = placements.map((placement) => {
    const channel = channelsById.get(placement.telegramChannelId);
    return {
      id: placement.telegramChannelId,
      title: channel?.title ?? tx("Telegram channel"),
      photoUrl: channel?.photoUrl ?? null,
    };
  });
  return (
    <TelegramChannelAvatarList
      channels={channels}
      ariaLabel={tx("Show {count} placement channels", { count: channels.length })}
    />
  );
}

function Status({
  placement,
  transitionTick,
  observedPublishedAt,
}: {
  placement: Placement;
  transitionTick: number;
  observedPublishedAt?: number;
}) {
  const tx = useUiText();
  const { t } = useDealText();
  const now = Math.max(
    useCountdownNow(countdownDeadline(placement, { animatesPending: true })),
    transitionTick,
  );
  const justPublished =
    observedPublishedAt != null &&
    now - observedPublishedAt < PUBLISHED_CONFIRMATION_MS;
  if (justPublished)
    return (
      <p className="mt-0.5 text-xs font-medium text-emerald-300">
        {tx("Published ✅")}
      </p>
    );
  const timer = placementTimer(placement, now, t);
  if (!timer) return null;
  const pending = timer.label === t("dealCard.placement.pending");
  return (
    <p
      className={`mt-0.5 inline-flex items-center gap-1.5 font-mono text-xs tabular-nums ${pending || timer.phase === "deletion" ? "text-amber-300" : "text-neutral-500"}`}
    >
      {timer.phase === "complete" ? (
        <Trash2 size={13} aria-hidden="true" />
      ) : timer.phase === "deletion" ? (
        <Timer size={13} aria-hidden="true" />
      ) : (
        <Hourglass size={13} aria-hidden="true" />
      )}
      {pending ? (
        <span aria-label={tx("Publication pending")}>
          {tx("Publication pending")}{".".repeat((Math.floor(now / 1_000) % 3) + 1)}
        </span>
      ) : (
        timer.label
      )}
    </p>
  );
}

export function AdSalePlacementLifecyclePreview({
  placements,
  channelsById,
}: {
  placements: Placement[];
  channelsById: Map<string, TelegramChannel>;
}) {
  const tx = useUiText();
  const { t, locale } = useDealText();
  const previousPublishedRef = useRef(
    new Map(placements.map((item) => [item.id, Boolean(item.publishedAt)])),
  );
  const [observedPublished, setObservedPublished] = useState<
    Record<string, number>
  >({});
  const [transitionTick, setTransitionTick] = useState(0);
  const publicationSignature = placements
    .map((item) => `${item.id}:${Boolean(item.publishedAt)}`)
    .join("|");
  useEffect(() => {
    const newlyObserved: Record<string, number> = {};
    for (const placement of placements) {
      const published = Boolean(placement.publishedAt);
      if (
        published &&
        previousPublishedRef.current.get(placement.id) === false
      ) {
        newlyObserved[placement.id] = Date.now();
      }
      previousPublishedRef.current.set(placement.id, published);
    }
    if (!Object.keys(newlyObserved).length) return;
    // Not cancelled by a refresh: the previous-state map already moved on, so a
    // cancelled update would lose the confirmation.
    window.queueMicrotask(() =>
      setObservedPublished((current) => ({ ...current, ...newlyObserved })),
    );
  }, [placements, publicationSignature]);
  // Depends only on the observations, so a refresh of placements during the
  // confirmation does not cancel its expiry.
  useEffect(() => {
    const timeouts = Object.values(observedPublished)
      .map((observedAt) => observedAt + PUBLISHED_CONFIRMATION_MS)
      .map((expiresAt) =>
        window.setTimeout(
          () => setTransitionTick((tick) => Math.max(tick, expiresAt)),
          Math.max(0, expiresAt - Date.now()),
        ),
      );
    return () => timeouts.forEach((timeout) => window.clearTimeout(timeout));
  }, [observedPublished]);
  const sameChannel =
    placements.length > 1 &&
    placements.every(
      (item) => item.telegramChannelId === placements[0].telegramChannelId,
    );
  const groups = sameChannel ? [placements] : groupedByWindow(placements);
  return (
    <div className="space-y-2">
      {groups.map((group) => {
        const formats = formatsLabel(group, t);
        const statusPlacement =
          group.find(
            (item) => hasLinkedPlacementPost(item) && !item.publishedAt,
          ) ?? group.find(hasLinkedPlacementPost);
        const groupObservedPublishedAt = group.every((item) => item.publishedAt)
          ? Math.max(...group.map((item) => observedPublished[item.id] ?? 0)) ||
            undefined
          : undefined;
        return (
          <div key={group.map(({ id }) => id).join("-")} className="min-w-0">
            <ChannelPreview
              placements={sameChannel ? [group[0]] : group}
              channelsById={channelsById}
            />
            <p className="mt-0.5 max-w-72 text-xs text-neutral-500">
              {lifecycleLabel(group, tx, locale)}
              {formats ? ` · ${formats}` : ""}
            </p>
            {sameChannel ? (
              <p className="mt-0.5 text-xs text-neutral-500">
                {tx("{count} placements", { count: group.length })}
              </p>
            ) : null}
            {statusPlacement ? (
              <Status
                placement={statusPlacement}
                transitionTick={transitionTick}
                observedPublishedAt={groupObservedPublishedAt}
              />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
