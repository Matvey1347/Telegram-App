"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { TelegramChannelSelectOption } from "@/lib/api-types/telegram/telegram-channels";
import { telegramPreviewPlainText } from "../telegram-post-preview-markup";
import { TelegramPostPreview } from "../telegram-post-preview";
import Link from "@/components/navigation/link";
import { useQuery } from "@tanstack/react-query";
import { Button, EmptyState, LoadingState } from "@/components/ui/primitives";
import { telegramChannelsApi } from "@/lib/api";
import { buildTelegramPostsUrl } from "@/lib/features/telegram/telegram-posts-url";
import { telegramPostKeys, workspaceKeys } from "@/lib/query-keys";
import { useI18n } from "@/providers/i18n-provider";

export function AutopilotReportDrafts({
  channel,
  runId,
}: {
  channel: TelegramChannelSelectOption;
  runId: string;
}) {
  const channelId = channel.id;
  const [activeIndex, setActiveIndex] = useState(0);
  const { t } = useI18n();
  const params = { autopilotRunId: runId, all: true };
  const drafts = useQuery({
    queryKey: telegramPostKeys.managedList(channelId, params),
    queryFn: () => telegramChannelsApi.managedPostsPage(channelId, params),
    enabled: Boolean(runId),
    // A report identifies the same posts, but their availability can change between visits.
    staleTime: 0,
  });

  const posts = drafts.data?.items;
  const emoji = useQuery({
    queryKey: workspaceKeys.telegramCustomEmojiPacks(),
    queryFn: () => telegramChannelsApi.customEmojiPacks(),
    enabled: posts?.some((post) => post.text?.includes("tg://emoji")) ?? false,
  });

  if (drafts.isLoading) return <LoadingState />;
  if (drafts.isError || !posts?.length) {
    return <EmptyState text={t("telegram.posts.autopilotReport.unavailable")} />;
  }
  const index = Math.min(activeIndex, posts.length - 1);
  const post = posts[index];
  return (
    <section className="mx-auto w-full min-w-0 max-w-md space-y-3">
      <h2 className="font-semibold">{t("telegram.posts.autopilotReport.title")}</h2>
      <div className="flex items-center justify-between gap-2">
        <Button
          variant="secondary"
          aria-label={t("telegram.posts.autopilotReport.previous")}
          disabled={index === 0}
          onClick={() => setActiveIndex(index - 1)}
        >
          <ChevronLeft size={16} />
        </Button>
        <span className="text-center text-sm font-medium text-neutral-300" aria-live="polite">
          {t("telegram.posts.autopilotReport.position", { index: index + 1, count: posts.length })}
        </span>
        <Button
          variant="secondary"
          aria-label={t("telegram.posts.autopilotReport.next")}
          disabled={index === posts.length - 1}
          onClick={() => setActiveIndex(index + 1)}
        >
          <ChevronRight size={16} />
        </Button>
      </div>
      <div className="mx-auto w-full max-w-[346px] [overflow-wrap:anywhere]">
        <Link
          className="mb-2 block rounded-md py-2 text-sm text-blue-300 hover:underline focus-visible:ring-2"
          href={buildTelegramPostsUrl({ channelId, postId: post.id, postView: "editor" })}
        >
          {t("telegram.posts.tabs.editor")}{post.title ? ` · ${telegramPreviewPlainText(post.title)}` : null}
        </Link>
        <TelegramPostPreview
          key={post.id}
          channelTitle={channel.title}
          channelPhotoUrl={channel.photoUrl}
          text={post.text ?? ""}
          formattedHtml={post.formattedText}
          imageUrls={post.imageUrls}
          mediaItems={post.mediaItems}
          hasMedia={post.hasMedia}
          buttonRows={post.buttonRows}
          customEmojiPacks={emoji.data?.packs}
          longTextMode="CAPTION_THEN_TEXT"
          captionLengthMax={post.captionLengthMaxUsed ?? channel.publishingCapabilities?.captionLengthMax}
          messageLengthMax={post.messageLengthMaxUsed ?? channel.publishingCapabilities?.messageLengthMax}
        />
      </div>
    </section>
  );
}
