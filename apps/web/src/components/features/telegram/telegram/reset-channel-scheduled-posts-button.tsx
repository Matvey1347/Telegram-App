"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RotateCcw } from "lucide-react";
import { telegramChannelsApi } from "@/lib/api";
import { telegramPostKeys } from "@/lib/query-keys";
import { invalidateManagedPostScheduleReads } from "./managed-post-cache";
import { Button, ConfirmActionModal, Modal } from "@/components/ui/primitives";
import { useAppToast } from "@/providers/toast-provider";
import { TelegramCardMenuAction } from "./telegram-card-actions-menu";
import { useI18n } from "@/providers/i18n-provider";
import { safeApiErrorMessage } from "@/i18n/error-localization";

export function ResetChannelScheduledPostsButton({
  channelId,
  channelTitle,
  postIds = [],
  onCompleted,
  presentation = "button",
}: {
  channelId: string;
  channelTitle: string;
  postIds?: string[];
  onCompleted?: () => void;
  presentation?: "button" | "menu";
}) {
  const { locale, t } = useI18n();
  const queryClient = useQueryClient();
  const { pushToast } = useAppToast();
  const [confirmationOpen, setConfirmationOpen] = useState(false);
  const [issues, setIssues] = useState<{
    deleted: number;
    returned: number;
    rows: Array<{ postId: string; reason?: string }>;
  } | null>(null);
  const pendingRefresh = useRef(false);
  const refresh = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: telegramPostKeys.managedLists(channelId),
      }),
      invalidateManagedPostScheduleReads(queryClient, channelId),
      queryClient.invalidateQueries({
        queryKey: telegramPostKeys.managedHistories(channelId),
      }),
      queryClient.invalidateQueries({
        queryKey: telegramPostKeys.linkTargets(channelId),
      }),
      queryClient.invalidateQueries({
        queryKey: telegramPostKeys.postGroups(channelId),
      }),
    ]);
  }, [channelId, queryClient]);
  useEffect(
    () => () => {
      if (pendingRefresh.current) {
        pendingRefresh.current = false;
        void refresh();
      }
    },
    [refresh],
  );
  const resetScheduled = useMutation({
    mutationFn: () =>
      telegramChannelsApi.resetChannelScheduledPostsToDrafts(
        channelId,
        postIds,
      ),
    onSuccess: async (result) => {
      const unresolved =
        result.results?.filter(
          (item) => item.status !== "DRAFTED" || item.reason,
        ) ?? [];
      const deleted = result.remoteScheduledDeletedCount;
      const returned = result.postsReturnedToDraftCount;
      if (unresolved.length) {
        pendingRefresh.current = true;
        setIssues({ deleted, returned, rows: unresolved });
        return;
      }
      await refresh();
      onCompleted?.();
      pushToast(
        deleted || returned
          ? t("telegram.posts.support.resetResult", { deleted, returned })
          : t("telegram.posts.support.resetEmpty"),
        "success",
        7000,
      );
    },
    onError: (error) => {
      pushToast(
        safeApiErrorMessage(
          error,
          locale,
          t,
          t("telegram.posts.support.resetError"),
        ),
        "error",
        7000,
      );
    },
  });

  return (
    <>
      {presentation === "menu" ? (
        <TelegramCardMenuAction
          label={
            resetScheduled.isPending
              ? t("telegram.posts.support.returning")
              : t("telegram.posts.support.returnDrafts")
          }
          icon={<RotateCcw size={17} className="shrink-0" />}
          danger
          disabled={resetScheduled.isPending}
          onClick={() => setConfirmationOpen(true)}
        />
      ) : (
        <Button
          variant="danger"
          className="shrink-0"
          disabled={resetScheduled.isPending}
          onClick={() => setConfirmationOpen(true)}
        >
          <span className="inline-flex items-center gap-2">
            <RotateCcw size={17} className="shrink-0" />
            {resetScheduled.isPending
              ? t("telegram.posts.support.returning")
              : t("telegram.posts.support.returnDrafts")}
          </span>
        </Button>
      )}
      <ConfirmActionModal
        open={confirmationOpen}
        onClose={() => setConfirmationOpen(false)}
        entityName={channelTitle}
        label={t("telegram.posts.support.returnDrafts")}
        description={t("telegram.posts.support.returnDraftsDescription")}
        onConfirm={() => resetScheduled.mutateAsync()}
      />
      <Modal
        open={issues !== null}
        onClose={() => {
          pendingRefresh.current = false;
          setIssues(null);
          void refresh().then(() => onCompleted?.());
        }}
        title={t("telegram.posts.support.resetIssuesTitle")}
      >
        {issues && (
          <div className="space-y-3 text-sm text-neutral-200">
            <p>
              {t("telegram.posts.support.resetResult", {
                deleted: issues.deleted,
                returned: issues.returned,
              })}
            </p>
            <ul className="space-y-3 break-words">
              {issues.rows.map((item, index) => {
                const linked = item.reason?.match(
                  /^Scheduled posts link to this post: ([\s\S]*)\.$/,
                );
                const reason = linked
                  ? t("telegram.posts.support.resetLinkedDependants", {
                      posts: linked[1],
                    })
                  : item.reason === "Could not check scheduled dependants."
                    ? t("telegram.posts.support.resetDependantsCheckFailed")
                    : item.reason === "Not an eligible ordinary schedule"
                      ? t("telegram.posts.support.resetNotEligible")
                      : item.reason ||
                        t("telegram.posts.support.reschedulePostFailed");
                return (
                  <li key={`${item.postId}-${index}`}>
                    <p className="font-medium">{item.postId}</p>
                    <p>{reason}</p>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </Modal>
    </>
  );
}
