"use client";

import Image from "next/image";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { EmptyState, LoadingState } from "@/components/ui/primitives";
import { telegramChannelsApi } from "@/lib/api";
import { buildTelegramPostsUrl } from "@/lib/features/telegram/telegram-posts-url";
import { telegramPostKeys } from "@/lib/query-keys";
import { useI18n } from "@/providers/i18n-provider";

export function AutopilotReportDrafts({ channelId, runId }: { channelId: string; runId: string }) {
  const { t } = useI18n();
  const params = { autopilotRunId: runId, all: true };
  const drafts = useQuery({
    queryKey: telegramPostKeys.managedList(channelId, params),
    queryFn: () => telegramChannelsApi.managedPostsPage(channelId, params),
    enabled: Boolean(runId),
    // A report identifies the same posts, but their availability can change between visits.
    staleTime: 0,
  });

  if (drafts.isLoading) return <LoadingState />;
  if (drafts.isError || !drafts.data?.items.length) {
    return <EmptyState text={t("telegram.posts.autopilotReport.unavailable")} />;
  }
  return (
    <section className="space-y-3">
      <h2 className="font-semibold">{t("telegram.posts.autopilotReport.title")} · {drafts.data.items.length}</h2>
      <ul className="grid gap-3 md:grid-cols-2">
        {drafts.data.items.map((draft) => {
          const photo = draft.mediaItems?.find((item) => item.kind === "PHOTO")?.url
            ?? draft.imageUrls?.[0];
          return (
          <li key={draft.id} className="min-w-0">
            <Link
              className="block h-full break-words rounded-lg border p-3 hover:bg-muted focus-visible:ring-2"
              href={buildTelegramPostsUrl({ channelId, postId: draft.id, postView: "editor" })}
            >
              {photo ? (
                <Image src={photo} alt="" width={400} height={400} unoptimized className="mb-2 h-48 w-full rounded-md object-contain" />
              ) : null}
              <p className="font-medium">{draft.title || t("telegram.posts.tabs.editor")}</p>
              {draft.text ? <p className="mt-1 line-clamp-3 text-sm text-muted-foreground">{draft.text}</p> : null}
            </Link>
          </li>
          );
        })}
      </ul>
    </section>
  );
}
