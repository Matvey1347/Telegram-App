"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { onlineManager, useQuery } from "@tanstack/react-query";
import type { PublicationSummaryChannel } from "@telegram-system/shared";
import Link from "@/components/navigation/link";
import { AppShell } from "@/components/layout/app-shell";
import { PageTabHead } from "@/components/layout/page-tab-head";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { aiPermissions } from "@/components/features/operations/ai/ai-format";
import { useChannelOrder } from "@/components/features/operations/dashboard/v2/use-channel-order";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/primitives";
import { PageHeader } from "@/components/ui/v2/primitives";
import { useAuth } from "@/hooks/use-auth";
import { useWorkspaceTimezone } from "@/hooks/use-workspace-timezone";
import { readPublicationSummary } from "@/lib/features/telegram/publication-summary-api";
import { buildTelegramPostsUrl } from "@/lib/features/telegram/telegram-posts-url";
import { telegramChannelKeys } from "@/lib/query-keys";
import { useI18n } from "@/providers/i18n-provider";
import { aiPostingMoney } from "../ai-posting/ai-posting-costs";
import { ChannelAvatarV2 } from "../telegram/v2/channel-parts";
import { TelegramPostsViewNavigation } from "../telegram/telegram-posts-workspace-navigation";
import styles from "./publication-summary.module.css";

/** The year is written only when the date is far enough to be misread. */
function dayLabel(iso: string, locale: string, timeZone: string) {
  const date = new Date(iso);
  const far = date.getTime() - Date.now() > 300 * 24 * 60 * 60 * 1000;
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone, ...(far ? { year: "numeric" } : {}) })
    .format(date).replace(".", "");
}

function Fact({ label, muted, note, children }: { label: string; muted: boolean; note?: string; children: React.ReactNode }) {
  return (
    <span className={styles.fact} data-muted={muted}>
      <small>{label}</small> <span>{children}</span>{note ? <> <span className={styles.note}>{note}</span></> : null}
    </span>
  );
}

function ChannelRow({ channel, costDays }: { channel: PublicationSummaryChannel; costDays?: number }) {
  const { t, locale } = useI18n();
  const timeZone = useWorkspaceTimezone();
  const { drafts, scheduledByBot, scheduledByBotUntil, scheduledInTelegram, scheduledUnknown, postCost } = channel;
  const date = scheduledByBotUntil && dayLabel(scheduledByBotUntil, locale, timeZone);
  // Not the bot's posts, so they stay out of its number and date.
  const others = [
    scheduledInTelegram ? t("telegram.posts.summary.inTelegram", { count: scheduledInTelegram }) : "",
    scheduledUnknown ? t("telegram.posts.summary.unknownSender", { count: scheduledUnknown }) : "",
  ].filter(Boolean).join(" · ");
  const content = <>
    <span className={styles.channel}><ChannelAvatarV2 channel={channel} /><b>{channel.title}</b></span>
    <Fact label={t("telegram.posts.summary.drafts")} muted={!drafts}>{drafts || t("telegram.posts.summary.none")}</Fact>
    <Fact label={t("telegram.posts.summary.bot")} muted={!scheduledByBot} note={others}>
      {date ? t("telegram.posts.summary.until", { count: scheduledByBot, date }) : t("telegram.posts.summary.none")}
    </Fact>
    {postCost && costDays ? (
      <Fact label={t("telegram.posts.summary.cost", { days: costDays })} muted={postCost.average === null}>
        {postCost.average !== null ? aiPostingMoney(postCost.average, locale === "ru")
          : t(postCost.generated ? "telegram.posts.summary.costPartial" : "telegram.posts.summary.costNone")}
      </Fact>
    ) : null}
  </>;
  // Publications of a channel the workspace cannot post to do not open: the page would switch to another channel.
  return channel.canPostMessages
    ? <Link href={buildTelegramPostsUrl({ channelId: channel.id, postView: "editor" })} className={styles.row}>{content}</Link>
    : <div className={styles.row}>{content}</div>;
}

const watchOnline = (notify: () => void) => onlineManager.subscribe(notify);
const isOnline = () => onlineManager.isOnline();

/** Every channel at once: what is in stock, until when the bot has posts, and what a post costs. */
function PublicationSummary() {
  const { t } = useI18n();
  const canSeeCost = aiPermissions(useAuth().workspace?.access).view;
  const summary = useQuery({
    queryKey: telegramChannelKeys.publicationSummary(canSeeCost),
    queryFn: ({ signal }) => readPublicationSummary(signal),
    // Each visit reads the numbers again and keeps nothing of the visit before: they change with every post,
    // and a price must not outlive the right to see it.
    gcTime: 0,
    placeholderData: undefined,
  });
  const online = useSyncExternalStore(watchOnline, isOnline, () => true);
  const loaded = summary.data?.channels;
  const normal = useMemo(() => (loaded ?? []).filter((channel) => !channel.isTest), [loaded]);
  const tests = useMemo(() => (loaded ?? []).filter((channel) => channel.isTest), [loaded]);
  const { channels: ordered, settling } = useChannelOrder(normal);
  const channels = [...ordered, ...tests];
  // Prices need the right as it is now and a server that can still take them back: offline, a paused
  // or a failed refresh would leave them on screen for as long as the page stays open.
  const fresh = online && summary.fetchStatus !== "paused" && !summary.isError;
  const cost = canSeeCost && fresh ? summary.data?.cost : undefined;
  if (summary.isPending || (settling && channels.length > 1)) return <LoadingState />;
  if (!loaded) return <ErrorState text={t("telegram.posts.summary.error")} onRetry={() => void summary.refetch()} />;
  if (!channels.length) return <EmptyState text={t("telegram.posts.summary.empty")} />;
  return (
    <div className={styles.table} data-cost={Boolean(cost)}>
      <div aria-hidden className={styles.head}>
        <span>{t("telegram.posts.summary.channel")}</span>
        <span>{t("telegram.posts.summary.drafts")}</span>
        <span>{t("telegram.posts.summary.bot")}</span>
        {cost ? <span>{t("telegram.posts.summary.cost", { days: cost.days })}</span> : null}
      </div>
      <ul>{channels.map((channel) => <li key={channel.id}><ChannelRow channel={channel} costDays={cost?.days} /></li>)}</ul>
    </div>
  );
}

/** A page of the v2 design only; in the classic one its address leads to the publications. */
export function PublicationSummaryPage() {
  const { t } = useI18n();
  const v2 = useIsV2();
  const router = useRouter();
  useEffect(() => { if (!v2) router.replace("/telegram-posts"); }, [router, v2]);
  const title = t("navigation.sub.postSummary");
  return (
    <AppShell>
      {v2 ? (
        <div className={styles.page}>
          <PageTabHead title={`${title} · ${t("navigation.posts")}`} emoji="✈️" color="#23734c" />
          <PageHeader title={title} />
          <TelegramPostsViewNavigation
            view="summary"
            onViewChange={(postView) => router.push(buildTelegramPostsUrl({ postView }))}
            labels={{ summary: title, "ai-posting": "AI Posting", calendar: t("telegram.posts.tabs.calendar"), editor: t("telegram.posts.tabs.editor") }}
          />
          <PublicationSummary />
        </div>
      ) : <LoadingState />}
    </AppShell>
  );
}
