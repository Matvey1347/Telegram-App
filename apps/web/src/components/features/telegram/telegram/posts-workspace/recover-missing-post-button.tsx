"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/primitives";
import { telegramChannelsApi, type TelegramManagedPost } from "@/lib/api";
import { telegramPostKeys } from "@/lib/query-keys";
import { useI18n } from "@/providers/i18n-provider";
import { useAppToast } from "@/providers/toast-provider";
import { safeApiErrorMessage } from "@/i18n/error-localization";
import { invalidateManagedPostScheduleReads } from "../managed-post-cache";

export function canOfferMissingRecovery(post: TelegramManagedPost | null | undefined) {
  return Boolean(post && post.origin === "SYSTEM" && post.status === "SCHEDULED" &&
    post.scheduleMode === "TELEGRAM_NATIVE" && post.telegramScheduledMessageIds.length && post.scheduledAt &&
    !["ADVERTISE", "MUTUAL_PROMOTION"].includes(post.group?.systemKey ?? ""));
}

export function RecoverMissingPostButton({
  channelId,
  postId,
  disabled,
}: {
  channelId: string;
  postId: string;
  disabled?: boolean;
}) {
  const { t, locale } = useI18n();
  const { pushToast } = useAppToast();
  const queryClient = useQueryClient();
  const recovery = useMutation({
    mutationFn: () =>
      telegramChannelsApi.recoverMissingPostToBot(channelId, postId),
    onSuccess: async () => {
      pushToast(t("telegram.posts.editor.recoverMissingDone"), "success");
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: telegramPostKeys.managedLists(channelId),
        }),
        queryClient.invalidateQueries({
          queryKey: telegramPostKeys.managedDetail(channelId, postId),
        }),
        invalidateManagedPostScheduleReads(queryClient, channelId),
      ]);
    },
    onError: (error) => {
      pushToast(
        safeApiErrorMessage(
          error,
          locale,
          t,
          t("telegram.posts.editor.recoverMissingError"),
        ),
        "error",
      );
    },
  });
  return (
    <div>
      <Button
        type="button"
        variant="secondary"
        disabled={disabled || recovery.isPending || recovery.isSuccess}
        onClick={() => recovery.mutate()}
      >
        {t("telegram.posts.editor.recoverMissing")}
      </Button>
    </div>
  );
}
