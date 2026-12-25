"use client";

import type {
  OperationsNotificationItem,
  OperationsNotificationUnreadCount,
} from "@telegram-system/shared";
import dynamic from "next/dynamic";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Bell } from "lucide-react";
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { operationsNotificationsApi } from "@/lib/features/operations/operations-notifications-api";
import {
  optimisticallyMarkNotificationsRead,
  restoreNotificationCache,
  type NotificationCacheSnapshot,
} from "@/lib/features/operations/operations-notifications-query";
import { operationsNotificationKeys } from "@/lib/query-keys";
import { useAppearance } from "@/providers/appearance-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useNotificationRealtime } from "./use-notification-realtime";
import { notificationCopy } from "./v2/notification-copy";

const PAGE_SIZE = 25;
const NotificationPanel = dynamic(
  () =>
    import("./notification-panel").then((module) => module.NotificationPanel),
  { loading: () => null },
);
const NotificationSheet = dynamic(
  () =>
    import("./v2/notification-sheet").then((module) => module.NotificationSheet),
  { loading: () => null },
);

export function NotificationCenter({
  workspaceId,
  enabled,
  compact = false,
}: {
  workspaceId: string;
  enabled: boolean;
  compact?: boolean;
}) {
  const queryClient = useQueryClient();
  const { appearance } = useAppearance();
  const locale = useOptionalI18n()?.locale;
  const russian = appearance.design === "v2" && locale === "ru";
  const copy = notificationCopy(russian);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [anchorStyle, setAnchorStyle] = useState<CSSProperties>();
  useNotificationRealtime({ workspaceId, enabled, panelOpen: open });

  const unreadQuery = useQuery({
    queryKey: operationsNotificationKeys.unread(workspaceId),
    queryFn: ({ signal }) => operationsNotificationsApi.unreadCount(signal),
    enabled: enabled && Boolean(workspaceId),
  });
  const listQuery = useInfiniteQuery({
    queryKey: operationsNotificationKeys.list(workspaceId),
    queryFn: ({ pageParam, signal }) =>
      operationsNotificationsApi.list(
        { limit: PAGE_SIZE, ...(pageParam ? { cursor: pageParam } : {}) },
        signal,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: enabled && Boolean(workspaceId) && open,
    // Reuse the panel rows briefly on close/reopen. Realtime events and stream
    // reconnects invalidate this key when the list may have changed.
    staleTime: 30_000,
  });

  const reconcileUnread = (result: OperationsNotificationUnreadCount) => {
    queryClient.setQueryData(
      operationsNotificationKeys.unread(workspaceId),
      result,
    );
  };
  const mutationLifecycle = (ids: readonly string[] | "all") => ({
    onMutate: async (): Promise<NotificationCacheSnapshot> => {
      await Promise.all([
        queryClient.cancelQueries({
          queryKey: operationsNotificationKeys.unread(workspaceId),
          exact: true,
        }),
        queryClient.cancelQueries({
          queryKey: operationsNotificationKeys.list(workspaceId),
          exact: true,
        }),
      ]);
      return optimisticallyMarkNotificationsRead(queryClient, workspaceId, ids);
    },
    onSuccess: reconcileUnread,
    onError: (
      _error: unknown,
      _variables: unknown,
      snapshot?: NotificationCacheSnapshot,
    ) => {
      if (snapshot)
        restoreNotificationCache(queryClient, workspaceId, snapshot);
    },
  });

  const markRead = useMutation({
    mutationFn: operationsNotificationsApi.markRead,
    ...mutationLifecycle([]),
    onMutate: async (id: string) => mutationLifecycle([id]).onMutate(),
  });
  const markVisible = useMutation({
    mutationFn: operationsNotificationsApi.markVisibleRead,
    ...mutationLifecycle([]),
    onMutate: async (ids: string[]) => mutationLifecycle(ids).onMutate(),
  });
  const markAll = useMutation({
    mutationFn: operationsNotificationsApi.markAllRead,
    ...mutationLifecycle("all"),
  });

  const updateAnchor = useCallback(() => {
    if (window.innerWidth < 1024 || !triggerRef.current) {
      setAnchorStyle(undefined);
      return;
    }
    const rect = triggerRef.current.getBoundingClientRect();
    setAnchorStyle({
      top: Math.min(rect.bottom + 8, window.innerHeight - 240),
      left: Math.max(12, Math.min(rect.right - 390, window.innerWidth - 402)),
    });
  }, []);
  useEffect(() => {
    if (!open) return;
    updateAnchor();
    window.addEventListener("resize", updateAnchor);
    return () => window.removeEventListener("resize", updateAnchor);
  }, [open, updateAnchor]);

  const close = useCallback(() => {
    setOpen(false);
  }, []);
  const items = useMemo(
    () => listQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [listQuery.data],
  );
  const unreadItems = useMemo(
    () => items.filter((item) => !item.readAt),
    [items],
  );
  const busy = markRead.isPending || markVisible.isPending || markAll.isPending;
  const mutationError = markRead.error ?? markVisible.error ?? markAll.error;

  if (!enabled || !workspaceId) return null;
  const unread = unreadQuery.data?.unread ?? 0;
  // The panel is anchored to the bell only on wide screens.
  const Panel =
    appearance.design === "v2" && !anchorStyle
      ? NotificationSheet
      : NotificationPanel;
  const badge = unread > 99 ? "99+" : String(unread);
  return (
    <div className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          updateAnchor();
          setOpen((current) => !current);
        }}
        className={`relative flex items-center justify-center rounded-lg border border-neutral-800 text-neutral-300 transition hover:bg-neutral-900 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${compact ? "h-8 w-8" : "h-10 w-10"}`}
        aria-label={copy.bell(unread)}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <Bell size={compact ? 16 : 18} />
        {unread ? (
          <span
            aria-hidden="true"
            className="absolute -right-1 -top-1 min-w-5 rounded-full border-2 border-neutral-950 bg-blue-500 px-1 text-center text-[10px] font-bold leading-4 text-white"
          >
            {badge}
          </span>
        ) : null}
      </button>
      {open ? (
        <Panel
          russian={russian}
          open={open}
          onClose={close}
          unread={unread}
          state={{
            items: unreadItems,
            loading: listQuery.isLoading,
            error: listQuery.isError && !listQuery.isFetchNextPageError,
            paginationError: listQuery.isFetchNextPageError,
            hasMore: Boolean(listQuery.hasNextPage),
            loadingMore: listQuery.isFetchingNextPage,
          }}
          busy={busy}
          onMarkAll={() => markAll.mutate(undefined)}
          onMarkVisible={() =>
            markVisible.mutate(
              unreadItems
                .flatMap((item) =>
                  item.presentation?.kind === "crm-message"
                    ? item.presentation.notificationIds
                    : [item.id],
                )
                .slice(0, 50),
            )
          }
          onOpenNotification={(notification: OperationsNotificationItem) => {
            if (!busy && !notification.readAt) {
              const groupedIds =
                notification.presentation?.kind === "crm-message"
                  ? notification.presentation.notificationIds
                  : [];
              if (groupedIds.length > 1) markVisible.mutate(groupedIds);
              else markRead.mutate(notification.id);
            }
            close();
          }}
          onRetry={() => void listQuery.refetch()}
          onLoadMore={() => void listQuery.fetchNextPage()}
          anchorStyle={anchorStyle}
          actionError={
            mutationError
              ? copy.readError
              : null
          }
        />
      ) : null}
    </div>
  );
}
