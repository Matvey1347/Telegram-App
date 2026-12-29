"use client";

import { createSlotParams, readSlot, useCreateRequest } from "@/hooks/use-create-request";
import { useI18n } from "@/providers/i18n-provider";
import { useWorkspaceTimezone } from "@/hooks/use-workspace-timezone";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, useEffect, useMemo } from "react";
import { type ChannelImportMode } from "@/components/features/telegram/telegram/channel-import-navigation";
import {
  parseTelegramPostsView,
  buildTelegramPostsLegacyRedirectUrl,
  buildTelegramPostsUrl,
} from "@/lib/features/telegram/telegram-posts-url";
import type { I18nNamespace } from "@/i18n/catalog";
import { FEATURE_I18N_REGISTRY } from "@/i18n/registry";
import { useQuery } from "@tanstack/react-query";
import { telegramChannelKeys } from "@/lib/query-keys";
import { telegramChannelsApi } from "@/lib/api";
import { AppShell } from "@/components/layout/app-shell";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { LoadingState, EmptyState } from "@/components/ui/primitives";
import { TelegramPostsHeaderWorkflows } from "@/components/features/telegram/telegram/telegram-posts-header-workflows";
import { TelegramPostsViewNavigation } from "../telegram-posts-workspace-navigation";
import {
  type TelegramPostsPageProps,
  type PostViewMode,
  lastSelectedTelegramPostsChannelKey,
} from "./telegram-post-workspace-model";
import { usePostsAccess } from "../use-posts-access";
import { AutopilotReportDrafts } from "./autopilot-report-drafts";
import { TelegramPostWorkspace } from "./telegram-post-workspace";

export function TelegramPostsPageClient({
  routeChannelId,
  routePostView,
}: TelegramPostsPageProps = {}) {
  const { t, ensureNamespaces, hasNamespaces } = useI18n();
  const v2 = useIsV2();
  const access = usePostsAccess();
  const workspaceTimezone = useWorkspaceTimezone();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [newPostToken, setNewPostToken] = useState(0);
  const [importMode, setImportMode] = useState<ChannelImportMode | null>(null);
  useEffect(() => {
    if (importMode) void ensureNamespaces(["telegram/posts/import"]);
  }, [ensureNamespaces, importMode]);
  const importTranslationsReady = hasNamespaces(["telegram/posts/import"]);
  const routeChannelIdValue = routeChannelId?.trim() || "";
  const channelId = routeChannelIdValue || searchParams.get("channelId") || "";
  const postId = searchParams.get("postId") || "";
  const autopilotRunId = searchParams.get("autopilotRunId");
  const requestedView = routePostView ?? parseTelegramPostsView(searchParams.get("postView"));
  const currentRoutePostView: PostViewMode =
    requestedView === "calendar" ? "calendar" : requestedView === "editor" || (!requestedView && postId) ? "editor" : "ai-posting";
  const routeNamespaces = useMemo<I18nNamespace[]>(
    () => [
      "ad-sales/common",
      "telegram/posts/common",
      currentRoutePostView === "calendar" ? "telegram/posts/calendar" : "telegram/posts/editor",
      ...(currentRoutePostView === "ai-posting" ? FEATURE_I18N_REGISTRY.posts.lazy.import : []),
    ],
    [currentRoutePostView],
  );
  useEffect(() => {
    void ensureNamespaces(routeNamespaces);
  }, [ensureNamespaces, routeNamespaces]);
  const routeTranslationsReady = hasNamespaces(routeNamespaces);
  const legacyRedirectUrl = useMemo(
    () =>
      routeChannelIdValue
        ? null
        : buildTelegramPostsLegacyRedirectUrl(searchParams),
    [routeChannelIdValue, searchParams],
  );
  const channels = useQuery({
    queryKey: telegramChannelKeys.select({
      canPostMessagesOnly: true,
      owned: true,
    }),
    queryFn: () =>
      telegramChannelsApi.select({
        canPostMessagesOnly: true,
        owned: true,
      }),
  });
  const availableChannels = useMemo(() => channels.data ?? [], [channels.data]);
  const channel = availableChannels.find((item) => item.id === channelId);
  const slot = readSlot(searchParams);
  // A time chosen for one channel must never open another channel's editor.
  const slotRejected = Boolean(slot && availableChannels.length && (!channel || slot.channelId !== channelId));

  useEffect(() => {
    if (typeof window === "undefined" || !availableChannels.length || slotRejected) return;
    const params = new URLSearchParams(searchParams.toString());
    const savedChannelId = window.localStorage.getItem(
      lastSelectedTelegramPostsChannelKey,
    );
    const savedChannelStillAvailable = savedChannelId
      ? availableChannels.some((item) => item.id === savedChannelId)
      : false;

    if (channelId) {
      const requestedChannelStillAvailable = availableChannels.some(
        (item) => item.id === channelId,
      );
      if (requestedChannelStillAvailable) {
        window.localStorage.setItem(
          lastSelectedTelegramPostsChannelKey,
          channelId,
        );
        if (legacyRedirectUrl) router.replace(legacyRedirectUrl);
        return;
      }

      if (autopilotRunId !== null) return;
      const fallbackChannelId = savedChannelStillAvailable
        ? savedChannelId
        : availableChannels[0]?.id;
      if (!fallbackChannelId) return;
      params.delete("postId");
      router.replace(
        buildTelegramPostsUrl({
          channelId: fallbackChannelId,
          postView: currentRoutePostView,
          extraParams: params,
        }),
      );
      return;
    }

    if (autopilotRunId !== null) return;
    const fallbackChannelId = savedChannelStillAvailable
      ? savedChannelId
      : availableChannels[0]?.id;
    if (!fallbackChannelId) return;
    router.replace(
      buildTelegramPostsUrl({
        channelId: fallbackChannelId,
        postId: postId || null,
        postView: currentRoutePostView,
        extraParams: params,
      }),
    );
  }, [
    availableChannels,
    autopilotRunId,
    channelId,
    currentRoutePostView,
    legacyRedirectUrl,
    postId,
    router,
    searchParams,
    slotRejected,
  ]);

  const startNewPost = () => {
    router.replace(buildTelegramPostsUrl({ channelId, postView: "editor" }));
    setNewPostToken((value) => value + 1);
  };
  // Wait for the channel route: `/telegram-posts` first redirects to the last used channel.
  useCreateRequest(["post"], (_, slot) => {
    if (!slot?.channelId) return startNewPost();
    // The slot stays in the address: Next remounts this page when its query changes, which would drop state.
    router.replace(buildTelegramPostsUrl({ channelId, postView: "editor", extraParams: createSlotParams(slot) }));
  }, Boolean(access.create && routeChannelIdValue && channel && !slotRejected));

  const navigateToChannel = (nextChannelId: string) => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(
        lastSelectedTelegramPostsChannelKey,
        nextChannelId,
      );
    }
    router.push(
      buildTelegramPostsUrl({
        channelId: nextChannelId,
        postView: currentRoutePostView,
      }),
    );
  };

  if (!routeTranslationsReady) {
    return (
      <AppShell>
        <LoadingState />
      </AppShell>
    );
  }

  return (
    <AppShell>
      {autopilotRunId === null ? (
        <TelegramPostsHeaderWorkflows
          channel={channel}
          channels={availableChannels}
          importMode={importMode}
          importTranslationsReady={importTranslationsReady}
          onChannelChange={navigateToChannel}
          onImportModeChange={setImportMode}
        />
      ) : null}
      {channels.isLoading || (autopilotRunId === null && !channel && !slotRejected && availableChannels.length > 0) ? <LoadingState /> : null}
      {channels.isError ? (
        <EmptyState text={t("common.error.generic")} />
      ) : null}
      {autopilotRunId !== null && !channel && !channels.isLoading && !channels.isError ? (
        <EmptyState text={t("telegram.posts.autopilotReport.unavailable")} />
      ) : null}
      {autopilotRunId === null && !channels.isLoading && !channels.error && !availableChannels.length ? (
        <>
          {v2 && <TelegramPostsViewNavigation
            view={currentRoutePostView}
            onViewChange={(postView) => router.push(buildTelegramPostsUrl({ postView }))}
            labels={{ summary: t("navigation.sub.postSummary"), "ai-posting": "AI Posting", calendar: t("telegram.posts.tabs.calendar"), editor: t("telegram.posts.tabs.editor") }}
          />}
          <EmptyState text={t("telegram.posts.noChannels")} />
        </>
      ) : null}
      {autopilotRunId === null && slotRejected ? (
        <EmptyState text={t("telegram.posts.slotChannelUnavailable")} />
      ) : null}
      {channel && autopilotRunId !== null ? (
        <AutopilotReportDrafts
          key={JSON.stringify([channel.id, autopilotRunId])}
          channel={channel}
          runId={autopilotRunId}
        />
      ) : null}
      {channel && autopilotRunId === null && !slotRejected ? (
        <div>
          <TelegramPostWorkspace
            key={channel.id}
            channelId={channel.id}
            channelTitle={channel.title}
            channelPhotoUrl={channel.photoUrl}
            channelUsername={channel.username}
            channelTelegramChatId={channel.telegramChatId}
            channelTimePosts={channel.timePosts || []}
            channelPublishingCapabilities={channel.publishingCapabilities}
            workspaceTimezone={workspaceTimezone}
            newPostToken={newPostToken}
            newPostAt={slot?.at ?? null}
            importMode={importMode}
            onImportModeChange={setImportMode}
            initialPostId={postId}
            initialPostView={currentRoutePostView}
            channels={availableChannels}
            onRequestNewPost={startNewPost}
            onPostSelect={(selectedPostId) => {
              router.replace(
                buildTelegramPostsUrl({
                  channelId: channel.id,
                  postId: selectedPostId,
                  postView: "editor",
                }),
              );
            }}
          />
        </div>
      ) : null}
    </AppShell>
  );
}
