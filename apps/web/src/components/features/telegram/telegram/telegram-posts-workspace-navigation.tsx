"use client";

import { Clock3, FileText, Sparkles } from "lucide-react";

import { PageTabHead } from "@/components/layout/page-tab-head";
import { SectionTabs, useIsV2 } from "@/components/layout/v2/section-tabs";
import { PUBLICATION_SUMMARY_PATH } from "@/lib/features/telegram/telegram-posts-url";
import { usePostsAccess } from "./use-posts-access";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useUiText } from "@/i18n/ui-text";

export type TelegramPostsPageView = "editor" | "calendar" | "ai-posting";

export function TelegramPostsPageTabHead({
  postView,
  channelTitle,
  channelPhotoUrl,
  labels,
}: {
  postView: TelegramPostsPageView;
  channelTitle: string;
  channelPhotoUrl?: string | null;
  labels: {
    editor: string;
    calendar: string;
  };
}) {
  const tx = useUiText();
  const title = postView === "ai-posting" ? "AI Posting" : labels[postView];
  const emoji = postView === "ai-posting" ? "✨" : postView === "calendar" ? "🗓️" : "✈️";
  const color = postView === "calendar" ? "#7c2d12" : "#2563eb";

  return (
    <PageTabHead
      title={tx("{title} · {channelTitle} · Telegram System", { title, channelTitle })}
      iconUrl={channelPhotoUrl || null}
      emoji={emoji}
      color={color}
    />
  );
}

export function TelegramPostsViewNavigation({
  view,
  onViewChange,
  labels,
}: {
  view: TelegramPostsPageView | "summary";
  onViewChange: (view: TelegramPostsPageView) => void;
  labels: Record<TelegramPostsPageView, string> & { summary?: string };
}) {
  const tx = useUiText();
  const v2 = useIsV2();
  const i18n = useOptionalI18n();
  const { aiPosting } = usePostsAccess();
  const tabs = [
    ...(aiPosting ? [{ view: "ai-posting" as const, icon: Sparkles }] : []),
    { view: "calendar" as const, icon: Clock3 },
    { view: "editor" as const, icon: FileText },
  ];

  if (v2) return (
    <SectionTabs
      label={i18n?.t("telegram.posts.channelViews") ?? tx("Channel publications")}
      tabs={[
        { id: "summary", label: labels.summary ?? "Summary", active: view === "summary", href: PUBLICATION_SUMMARY_PATH },
        ...tabs.map((tab) => ({ id: tab.view, label: labels[tab.view], active: tab.view === view, onSelect: () => onViewChange(tab.view) })),
      ]}
    />
  );
  return (
    <div
      role="tablist"
      aria-label={i18n?.t("telegram.posts.channelViews") ?? tx("Channel publications")}
      className="inline-flex max-w-full flex-wrap rounded-lg border border-neutral-800 bg-neutral-950 p-1"
    >
      {tabs.map(({ view: value, icon: Icon }) => (
        <button
          key={value}
          type="button"
          role="tab"
          aria-selected={view === value}
          onClick={() => onViewChange(value)}
          className={`flex items-center gap-2 rounded-md px-2.5 py-2 text-sm sm:px-4 ${
            view === value
              ? "bg-blue-600 text-white"
              : "text-neutral-400 hover:text-white"
          }`}
        >
          <Icon size={15} />
          {labels[value]}
        </button>
      ))}
    </div>
  );
}
